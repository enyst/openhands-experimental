/**
 * What one bridge must not lose across a restart: its settings, the messages
 * people sent, which conversation each thread talks to, and the replies not
 * delivered yet. One SQLite file per bridge, deleted on disconnect.
 *
 * A message is stored before the app is told it arrived, and a reply before
 * the conversation's cursor moves past it, so a crash repeats work instead of
 * losing it. Repeats are harmless: a message's id is derived from the app's
 * own, and the agent-server saves an id once.
 */

import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

/** How long a handled message's id is kept, to recognize a redelivery. */
const SEEN_MS = 7 * 24 * 60 * 60 * 1000;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS lanes (
  lane TEXT PRIMARY KEY,
  channel TEXT NOT NULL,
  thread TEXT,
  conversation_id TEXT NOT NULL,
  started INTEGER NOT NULL DEFAULT 0,
  -- Set while a reply is due: the last message sent, and the event read last.
  awaiting TEXT,
  cursor TEXT,
  replied INTEGER NOT NULL DEFAULT 0,
  noticed INTEGER NOT NULL DEFAULT 0,
  active_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS inbox (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  lane TEXT NOT NULL,
  channel TEXT NOT NULL,
  thread TEXT,
  -- The app's own event; NULL once handled, when only the id is still needed.
  event TEXT,
  at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS inbox_waiting ON inbox (lane, seq) WHERE event IS NOT NULL;
CREATE TABLE IF NOT EXISTS outbox (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  lane TEXT NOT NULL,
  channel TEXT NOT NULL,
  thread TEXT,
  text TEXT NOT NULL,
  sending INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_at INTEGER NOT NULL DEFAULT 0
);
`;

/** @param {{ file: string, now?: () => number }} options */
export function openQueue({ file, now = Date.now }) {
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(file);
  // Exclusive: a second front on the same state must not answer people twice.
  db.exec("PRAGMA locking_mode = EXCLUSIVE; PRAGMA journal_mode = WAL;");
  db.exec(SCHEMA);
  const statements = new Map();
  const q = (sql) => {
    if (!statements.has(sql)) statements.set(sql, db.prepare(sql));
    return statements.get(sql);
  };
  const transaction = (run) => {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = run();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  };

  return {
    /** Sends a stopped process left open: they may have arrived, so they go. */
    dropUnsettledSends: () =>
      Number(q("DELETE FROM outbox WHERE sending = 1").run().changes),

    getSettings() {
      const row = q("SELECT value FROM settings WHERE key = 'settings'").get();
      return row ? JSON.parse(row.value) : null;
    },
    setSettings(settings) {
      q("INSERT OR REPLACE INTO settings VALUES ('settings', ?)").run(
        JSON.stringify(settings),
      );
    },

    /** Store a message; false when it was stored before. */
    accept({ id, lane, channel, thread, event }) {
      const at = now();
      q("DELETE FROM inbox WHERE event IS NULL AND at < ?").run(at - SEEN_MS);
      return (
        q(
          `INSERT OR IGNORE INTO inbox (id, lane, channel, thread, event, at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        ).run(id, lane, channel, thread, JSON.stringify(event), at).changes > 0
      );
    },

    /** Whether people already talk to OpenHands here, or just began to. */
    knows: (lane) =>
      q(
        `SELECT 1 FROM lanes WHERE lane = ?1
         UNION SELECT 1 FROM inbox WHERE lane = ?1 AND event IS NOT NULL`,
      ).get(lane) !== undefined,

    /** The oldest waiting message of each lane, when its time has come. */
    waitingMessages: () =>
      q(
        `SELECT * FROM inbox WHERE next_at <= ? AND seq IN
         (SELECT MIN(seq) FROM inbox WHERE event IS NOT NULL GROUP BY lane)`,
      )
        .all(now())
        .map((row) => ({ ...row, event: JSON.parse(row.event) })),
    finishMessage(id) {
      q("UPDATE inbox SET event = NULL WHERE id = ?").run(id);
    },
    /** Wait without counting it as a failed attempt. */
    holdMessage(id, ms) {
      q("UPDATE inbox SET next_at = ? WHERE id = ?").run(now() + ms, id);
    },
    delayMessage(id, ms) {
      q(
        "UPDATE inbox SET attempts = attempts + 1, next_at = ? WHERE id = ?",
      ).run(now() + ms, id);
    },

    getLane: (lane) => q("SELECT * FROM lanes WHERE lane = ?").get(lane),
    /** The lane, pointed at a new conversation that is still to be started. */
    openLane({ lane, channel, thread }) {
      q(
        `INSERT OR REPLACE INTO lanes (lane, channel, thread, conversation_id)
         VALUES (?, ?, ?, ?)`,
      ).run(lane, channel, thread, randomUUID());
      return this.getLane(lane);
    },
    markStarted(lane) {
      q("UPDATE lanes SET started = 1 WHERE lane = ?").run(lane);
    },
    /**
     * The agent has the message: a reply is due. While one was already due,
     * reading goes on from where it was; otherwise it starts at this message,
     * so what others said in the conversation since stays out of the app.
     */
    messageSent({ id, lane }) {
      transaction(() => {
        this.finishMessage(id);
        q(
          `UPDATE lanes SET cursor = CASE WHEN awaiting IS NULL THEN ?1 ELSE cursor END,
           awaiting = ?1, replied = 0, noticed = 0, active_at = ?2 WHERE lane = ?3`,
        ).run(id, now(), lane);
      });
    },

    lanesAwaiting: () =>
      q("SELECT * FROM lanes WHERE awaiting IS NOT NULL").all(),
    /** Save a lane's progress and the texts to deliver, together. */
    advance({ lane, channel, thread }, progress, texts) {
      transaction(() => {
        q(
          `UPDATE lanes SET awaiting = ?, cursor = ?, replied = ?, noticed = ?,
           active_at = ? WHERE lane = ?`,
        ).run(
          progress.awaiting,
          progress.cursor,
          Number(progress.replied),
          Number(progress.noticed),
          progress.active_at,
          lane,
        );
        for (const text of texts) this.enqueue({ lane, channel, thread }, text);
      });
    },

    enqueue({ lane, channel, thread }, text) {
      q(
        "INSERT INTO outbox (lane, channel, thread, text) VALUES (?, ?, ?, ?)",
      ).run(lane, channel, thread, text);
    },
    /** The oldest reply of each lane, when its time has come. */
    waitingReplies: () =>
      q(
        `SELECT * FROM outbox WHERE next_at <= ? AND seq IN
         (SELECT MIN(seq) FROM outbox GROUP BY lane)`,
      ).all(now()),
    markSending(seq) {
      q("UPDATE outbox SET sending = 1 WHERE seq = ?").run(seq);
    },
    dropReply(seq) {
      q("DELETE FROM outbox WHERE seq = ?").run(seq);
    },
    delayReply(seq, ms) {
      q(
        `UPDATE outbox SET sending = 0, attempts = attempts + 1, next_at = ?
         WHERE seq = ?`,
      ).run(now() + ms, seq);
    },

    close: () => db.close(),
  };
}
