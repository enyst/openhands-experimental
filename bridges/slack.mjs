/**
 * Slack, as a bridge uses it: messages arrive over Socket Mode (a WebSocket
 * this host opens, so it needs no public address), everything else is the Web
 * API. Two tokens: the bot token (xoxb-) reads and writes, the app token
 * (xapp-) only opens the socket.
 */

import { createHash } from "node:crypto";
import { WebSocket } from "ws";

import { DeliveryError } from "./relay.mjs";

const API = "https://slack.com/api";
const TIMEOUT_MS = 30_000;
/** Slack takes 12,000 characters of Markdown in one message. */
const MESSAGE_LIMIT = 11_500;
const PEOPLE_TTL_MS = 10 * 60 * 1000;
const EARLIER_MESSAGES = 50;

const BOT_SCOPES = [
  "app_mentions:read",
  "channels:history",
  "chat:write",
  "groups:history",
  "im:history",
  "reactions:write",
  "users:read",
];

/** Opens Slack's "create an app" page with everything filled in. */
export const SLACK_APP_URL = `https://api.slack.com/apps?${new URLSearchParams({
  new_app: "1",
  manifest_json: JSON.stringify({
    display_information: { name: "OpenHands" },
    features: {
      app_home: {
        messages_tab_enabled: true,
        messages_tab_read_only_enabled: false,
      },
      bot_user: { display_name: "OpenHands", always_online: true },
    },
    oauth_config: { scopes: { bot: BOT_SCOPES } },
    settings: {
      event_subscriptions: {
        bot_events: [
          "app_mention",
          "message.channels",
          "message.groups",
          "message.im",
        ],
      },
      socket_mode_enabled: true,
    },
  }),
})}`;

const AUTH_ERRORS = new Set([
  "account_inactive",
  "invalid_auth",
  "not_authed",
  "token_expired",
  "token_revoked",
]);
/** Slack did nothing, and says so. Its other failures may have done it. */
const NOT_DONE = new Set(["ratelimited", "service_unavailable"]);
const MAYBE_DONE = new Set(["fatal_error", "internal_error"]);
const NOT_SENT = new Set([
  "EAI_AGAIN",
  "ECONNREFUSED",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENOTFOUND",
  "UND_ERR_CONNECT_TIMEOUT",
]);

/** Call the Web API; throws DeliveryError, with Slack's own code as message. */
export function createSlackApi({ fetchImpl = globalThis.fetch } = {}) {
  return async function call(token, method, params = {}) {
    let response;
    let body;
    try {
      response = await fetchImpl(`${API}/${method}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: new URLSearchParams(params),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (response.status !== 429) body = await response.json();
    } catch (error) {
      const kind = NOT_SENT.has(error.cause?.code) ? "retry" : "unknown";
      throw new DeliveryError(kind, `${method}: no answer from Slack`);
    }
    if (response.status === 429) {
      const seconds = Number(response.headers.get("retry-after")) || 1;
      throw new DeliveryError("retry", `${method}: busy`, seconds * 1000);
    }
    if (body.ok) {
      const scopes = response.headers.get("x-oauth-scopes");
      return { ...body, scopes: scopes?.split(",").map((s) => s.trim()) };
    }
    const code = String(body.error);
    let kind = "refused";
    if (AUTH_ERRORS.has(code)) kind = "auth";
    else if (NOT_DONE.has(code)) kind = "retry";
    else if (MAYBE_DONE.has(code)) kind = "unknown";
    throw new DeliveryError(kind, code);
  };
}

const nameOf = (user) =>
  user.profile?.display_name || user.profile?.real_name || user.name || user.id;

const isGuest = (user) => user.is_restricted || user.is_ultra_restricted;

/** The workspace and bot behind two tokens; throws a sentence for the form. */
export async function checkSlackTokens(call, { botToken, appToken }) {
  const refused = (what) => (error) => {
    throw new Error(
      error.kind === "refused" || error.kind === "auth"
        ? `Slack refused the ${what} (${error.message}).`
        : "Slack did not answer. Try again.",
    );
  };
  if (!botToken.startsWith("xoxb-"))
    throw new Error("The bot token starts with xoxb-.");
  if (!appToken.startsWith("xapp-"))
    throw new Error("The app token starts with xapp-.");
  const bot = await call(botToken, "auth.test").catch(refused("bot token"));
  const missing = BOT_SCOPES.filter(
    (s) => bot.scopes && !bot.scopes.includes(s),
  );
  if (missing.length)
    throw new Error(
      `The Slack app is missing these bot scopes: ${missing.join(", ")}.`,
    );
  await call(appToken, "apps.connections.open").catch(refused("app token"));
  return { team: { id: bot.team_id, name: bot.team }, botId: bot.user_id };
}

/**
 * Find the people a write member named, by @name, full name or member ID.
 * `known` keeps those found before, whatever they are called now.
 */
export async function findSlackPeople(call, botToken, names, known) {
  const users = [];
  let cursor = "";
  do {
    const page = await call(botToken, "users.list", { limit: "200", cursor });
    users.push(...page.members.filter((u) => !u.deleted && !u.is_bot));
    cursor = page.response_metadata?.next_cursor ?? "";
  } while (cursor);
  const people = names.map((entry) => {
    const before = known.find(({ name }) => name === entry);
    if (before) return before;
    const wanted = entry.replace(/^@/, "").toLowerCase();
    const found = users.filter((user) =>
      [
        user.id,
        user.name,
        user.profile?.display_name,
        user.profile?.real_name,
      ].some((name) => name?.toLowerCase() === wanted),
    );
    if (!found.length)
      throw new Error(`Nobody in this workspace is called ${entry}.`);
    if (found.length > 1)
      throw new Error(
        `More than one person is called ${entry}. Use their member ID, from their Slack profile.`,
      );
    // People choose their names themselves, guests too.
    if (isGuest(found[0]) && found[0].id.toLowerCase() !== wanted)
      throw new Error(
        `${entry} is a guest in this workspace. To allow them, use their member ID: ${found[0].id}.`,
      );
    return { id: found[0].id, name: entry };
  });
  return [...new Map(people.map((person) => [person.id, person])).values()];
}

/** The same id for the same Slack message, in the UUID form a message id has. */
function messageId(...parts) {
  const hex = createHash("sha256").update(parts.join(":")).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

const unescapeText = (text) =>
  text.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");

/** Cut a long reply where a paragraph or line ends. */
function split(text) {
  const parts = [];
  let rest = text;
  while (rest.length > MESSAGE_LIMIT) {
    const head = rest.slice(0, MESSAGE_LIMIT);
    const cut = [head.lastIndexOf("\n\n"), head.lastIndexOf("\n")].find(
      (at) => at > MESSAGE_LIMIT / 2,
    );
    parts.push(rest.slice(0, cut ?? MESSAGE_LIMIT));
    rest = rest.slice(cut ?? MESSAGE_LIMIT).trimStart();
  }
  return [...parts, rest];
}

/**
 * The relay's app for one Slack workspace.
 *
 * @param {object} options
 * @param {ReturnType<typeof createSlackApi>} options.call
 * @param {string} options.botToken
 * @param {{ id: string }} options.team
 * @param {string} options.botId The bot's own user id
 * @param {() => "everyone" | { id: string }[]} options.allowed
 * @param {ReturnType<typeof import("./queue.mjs").openQueue>} options.queue
 */
export function createSlackApp({
  call,
  botToken,
  team,
  botId,
  allowed,
  queue,
}) {
  const people = new Map();
  async function person(id) {
    const known = people.get(id);
    if (known && Date.now() - known.at < PEOPLE_TTL_MS) return known.user;
    const { user } = await call(botToken, "users.info", { user: id });
    people.set(id, { user, at: Date.now() });
    return user;
  }
  const personName = (id) => person(id).then(nameOf, () => id);

  function mayAsk(user) {
    const list = allowed();
    if (list !== "everyone") return list.some(({ id }) => id === user.id);
    // Everyone in the workspace: not its guests, nor people from others
    // who share a channel with it.
    return user.team_id === team.id && !isGuest(user) && !user.is_stranger;
  }

  /** A Slack message as plain text, with names for ids. */
  async function plainText({ text = "", files = [] }) {
    const ids = [...text.matchAll(/<@(\w+)(?:\|[^>]*)?>/g)].map((m) => m[1]);
    const names = new Map();
    for (const id of new Set(ids))
      names.set(id, id === botId ? "" : `@${await personName(id)}`);
    const plain = text
      .replace(/<@(\w+)(?:\|[^>]*)?>/g, (_, id) => names.get(id))
      .replace(/<#\w+\|([^>]*)>/g, "#$1")
      .replace(/<!(?:subteam\^\w+\|)?@?([^>|]*)[^>]*>/g, "@$1")
      .replace(/<([^>|]+)\|([^>]+)>/g, "$2 ($1)")
      .replace(/<([^>]+)>/g, "$1");
    return [
      unescapeText(plain).trim(),
      ...files.map((f) => `[Attached in Slack, not readable here: ${f.name}]`),
    ]
      .filter(Boolean)
      .join("\n");
  }

  /**
   * What was said in a thread before OpenHands was asked to join, by people
   * who may ask it themselves: anything else could steer the agent in the
   * name of whoever asks.
   */
  async function earlierMessages({ channel, thread_ts: thread, ts }) {
    if (!thread) return "";
    const { messages } = await call(botToken, "conversations.replies", {
      channel,
      ts: thread,
      latest: ts,
      limit: "200",
    });
    const lines = [];
    let leftOut = 0;
    for (const message of messages
      .filter((m) => m.ts !== ts)
      .slice(-EARLIER_MESSAGES)) {
      const user =
        message.user &&
        (await person(message.user).catch((error) => {
          if (error.kind !== "refused") throw error;
          return null;
        }));
      if (user && (user.id === botId || mayAsk(user)))
        lines.push(`${nameOf(user)}: ${await plainText(message)}`);
      else leftOut += 1;
    }
    if (leftOut)
      lines.unshift(
        `(Left out: ${leftOut} from people or apps that may not use OpenHands.)`,
      );
    if (!lines.length) return "";
    return `Said earlier in this Slack thread, for context:\n\n${lines.join("\n")}\n\nThe message to you:\n\n`;
  }

  return {
    split,

    /**
     * Store what Slack delivered, if it is for the agent: a mention, a direct
     * message, or any later message in a thread the agent is already in.
     * True when it is new. Throws when it could not be stored, so Slack is
     * not told that it arrived and delivers it again.
     */
    accept({ event }) {
      if (!["app_mention", "message"].includes(event?.type)) return false;
      if (!event.user || event.user === botId || event.bot_id) return false;
      if (
        ![undefined, "file_share", "thread_broadcast"].includes(event.subtype)
      )
        return false;
      const direct = event.channel.startsWith("D");
      const asked =
        direct ||
        event.type === "app_mention" ||
        (event.text ?? "").includes(`<@${botId}>`);
      // A direct message is one conversation, threads in it included.
      const lane = direct
        ? event.channel
        : `${event.channel}:${event.thread_ts ?? event.ts}`;
      if (!asked && !queue.knows(lane)) return false;
      const { channel, ts, thread_ts, user, text, files } = event;
      return queue.accept({
        id: messageId("slack", team.id, channel, ts),
        lane,
        event: {
          asked,
          channel,
          ts,
          thread_ts,
          user,
          text,
          files: files?.map(({ name }) => ({ name })),
        },
      });
    },

    async read(event, { known, first }) {
      const { channel, ts, thread_ts: thread, user: id } = event;
      // The mention that opened this thread was turned down.
      if (!known && !event.asked) return null;
      const user = await person(id);
      if (!mayAsk(user)) {
        if (event.asked)
          await call(botToken, "chat.postEphemeral", {
            channel,
            user: id,
            ...(thread ? { thread_ts: thread } : {}),
            text: "You can't talk to OpenHands here yet. Someone with write access to it can add you, in Settings > Connections.",
          }).catch(() => {});
        return null;
      }
      // Only a sign that it arrived.
      await call(botToken, "reactions.add", {
        channel,
        timestamp: ts,
        name: "eyes",
      }).catch(() => {});
      const before = first
        ? await earlierMessages(event).catch((error) => {
            if (error.kind === "retry") throw error;
            // No reason to leave the person waiting.
            return "(What was said earlier in this Slack thread could not be read.)\n\n";
          })
        : "";
      return {
        text: before + (await plainText(event)),
        // Anyone in Slack can take a member's name.
        author: { id: `slack:${id}`, name: `${nameOf(user)} (Slack)` },
      };
    },

    async send({ lane, text }) {
      const [channel, thread] = lane.split(":");
      await call(botToken, "chat.postMessage", {
        channel,
        ...(thread ? { thread_ts: thread } : {}),
        // The agent's words must not ping a whole channel, and Slack must not
        // fetch the links in them.
        markdown_text: text.replace(
          /<!|@(?=channel|here|everyone)/g,
          "$&\u200b",
        ),
        unfurl_links: "false",
        unfurl_media: "false",
      });
    },
  };
}

const HEARTBEAT_MS = 20_000;

/**
 * Keep a Socket Mode connection open.
 *
 * @param {object} options
 * @param {ReturnType<typeof createSlackApi>} options.call
 * @param {string} options.appToken
 * @param {(payload: object) => void} options.onEvent Acknowledged to Slack
 *   once it returns; when it throws, Slack delivers the event again
 * @param {(online: boolean) => void} options.onOnline
 * @param {() => void} options.onRefused The app token no longer works
 * @param {(m: string) => void} [options.log]
 */
export function openSlackSocket({
  call,
  appToken,
  onEvent,
  onOnline,
  onRefused,
  log = () => {},
}) {
  let socket = null;
  let timer = null;
  let failures = 0;
  let closed = false;

  function reconnect() {
    if (closed) return;
    onOnline(false);
    timer = setTimeout(connect, Math.min(1_000 * 2 ** failures, 60_000));
    failures += 1;
  }

  async function connect() {
    let url;
    try {
      ({ url } = await call(appToken, "apps.connections.open"));
    } catch (error) {
      if (closed) return;
      log(`cannot open a connection to Slack: ${error.message}`);
      if (error.kind === "auth") onRefused();
      else reconnect();
      return;
    }
    if (closed) return;
    const ws = new WebSocket(url);
    socket = ws;
    // A connection can die without a word; ask, and give up on silence.
    let alive = true;
    const heartbeat = setInterval(() => {
      if (!alive) {
        ws.terminate();
        return;
      }
      alive = false;
      if (ws.readyState === WebSocket.OPEN) ws.ping();
    }, HEARTBEAT_MS);
    ws.on("pong", () => (alive = true));
    ws.on("message", (data) => {
      alive = true;
      try {
        const message = JSON.parse(data.toString());
        if (message.type === "hello") {
          failures = 0;
          onOnline(true);
        }
        // Slack renews connections every few hours, and says so first.
        if (message.type === "disconnect") ws.close();
        if (message.type === "events_api") onEvent(message.payload);
        if (message.envelope_id)
          ws.send(JSON.stringify({ envelope_id: message.envelope_id }));
      } catch (error) {
        log(`a Slack event was not stored: ${error.message}`);
      }
    });
    ws.on("error", (error) => log(`Slack connection: ${error.message}`));
    ws.on("close", () => {
      clearInterval(heartbeat);
      reconnect();
    });
  }

  void connect();
  return {
    close() {
      closed = true;
      clearTimeout(timer);
      socket?.terminate();
    },
  };
}
