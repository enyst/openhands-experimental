/**
 * Connections: the apps where people can talk to OpenHands. A write member
 * connects one on Settings > Connections, and the front runs its bridge until
 * it is disconnected. Slack is the only one so far.
 *
 * Each bridge is an agent of its own on the Members page. Its key and the
 * app's tokens are one entry in the OS keyring; the rest is in the bridge's
 * queue file. Without a keyring nothing can be connected.
 */

import { existsSync, rmSync } from "node:fs";
import path from "node:path";

import { StoreError } from "../auth/store.mjs";
import { createAgentServerClient } from "./agent-server.mjs";
import { openQueue } from "./queue.mjs";
import { DeliveryError, createRelay } from "./relay.mjs";
import {
  SLACK_APP_URL,
  checkSlackTokens,
  createSlackApi,
  createSlackApp,
  findSlackPeople,
  openSlackSocket,
} from "./slack.mjs";

const SLACK_SECRETS = "canvas-connection-slack";
const SLACK_AGENT = "Slack bridge";
const MAX_PEOPLE = 200;

/** Everyone, or names a write member typed. */
function readPeople(value) {
  if (value === "everyone") return value;
  const names = Array.isArray(value)
    ? value.map((name) => String(name).trim()).filter(Boolean)
    : [];
  if (!names.length || names.length > MAX_PEOPLE)
    throw new StoreError("invalid", "List who can use it, or allow everyone.");
  return names;
}

/**
 * @param {object} options
 * @param {string} options.dir Where the queue files go
 * @param {{ read: Function, write: Function, remove: Function } | null} options.keyring
 * @param {string | null} options.keyringMissing Why there is no keyring
 * @param {ReturnType<typeof import("../auth/store.mjs").openMemberStore>} options.store
 * @param {(text: string) => Promise<boolean>} [options.mayLeave] Asked before a
 *   reply goes out: a whole channel reads it
 * @param {string} options.publicUrl Where people open Canvas, for links
 * @param {typeof fetch} [options.fetchImpl]
 * @param {(m: string) => void} [options.log]
 */
export function createConnections({
  dir,
  keyring,
  keyringMissing,
  store,
  mayLeave = async () => true,
  publicUrl,
  fetchImpl = globalThis.fetch,
  log = () => {},
}) {
  const file = path.join(dir, "bridges", "slack.sqlite");
  const call = createSlackApi({ fetchImpl });
  /** The front's own address: bridges come in through its gate. */
  let frontUrl = null;
  /** The running Slack bridge, or null. */
  let slack = null;
  let changing = false;

  const readSecrets = () => {
    try {
      return JSON.parse(keyring?.read(SLACK_SECRETS) ?? "null");
    } catch {
      return null;
    }
  };

  /** Run the bridge from what is stored. */
  function run() {
    const queue = openQueue({ file });
    const settings = queue.getSettings();
    if (!settings) {
      queue.close();
      throw new Error("its queue has no settings");
    }
    const bridge = {
      queue,
      settings,
      online: false,
      problem: null,
      stop: async () => queue.close(),
    };
    slack = bridge;
    const secrets = readSecrets();
    if (!secrets) {
      bridge.problem = "keyring";
      return;
    }
    const app = createSlackApp({
      call,
      botToken: secrets.botToken,
      team: bridge.settings.team,
      botId: bridge.settings.botId,
      allowed: () => bridge.settings.people,
      queue,
    });
    const cut = new AbortController();
    const fail = (problem) => {
      log(`the Slack bridge stopped: ${problem}`);
      bridge.problem = problem;
      bridge.online = false;
      socket.close();
    };
    const socket = openSlackSocket({
      call,
      appToken: secrets.appToken,
      onEvent: (payload) => {
        if (app.accept(payload)) relay.wake();
      },
      onOnline: (online) => (bridge.online = online),
      onRefused: () => {
        fail("app_token");
        void relay.stop();
      },
      log,
    });
    const relay = createRelay({
      queue,
      app,
      agentServer: createAgentServerClient({
        url: frontUrl,
        key: secrets.agentKey,
        source: "slack",
        fetchImpl,
        signal: cut.signal,
      }),
      linkTo: (id) => `${publicUrl}conversations/${id}`,
      mayLeave,
      isPaused: () => bridge.settings.paused,
      onProblem: fail,
      log,
    });
    bridge.wake = relay.wake;
    bridge.stop = async () => {
      socket.close();
      cut.abort();
      await relay.stop();
      queue.close();
    };
  }

  async function stop() {
    const bridge = slack;
    slack = null;
    await bridge?.stop();
  }

  function change(settings) {
    slack.settings = { ...slack.settings, ...settings };
    slack.queue.setSettings(slack.settings);
  }

  /** The people allowed, by Slack ID; those allowed now are not looked up again. */
  async function resolvePeople(botToken, people) {
    if (people === "everyone") return people;
    const allowed = slack?.settings.people;
    const known = Array.isArray(allowed) ? allowed : [];
    try {
      return await findSlackPeople(call, botToken, people, known);
    } catch (error) {
      if (!(error instanceof DeliveryError)) throw error;
      throw new Error(`Slack did not list its people (${error.message}).`);
    }
  }

  /** One change at a time, with what Slack or a person got wrong as a 400. */
  async function exclusively(work) {
    if (changing)
      throw new StoreError("conflict", "Another change is still being made.");
    changing = true;
    try {
      return await work();
    } catch (error) {
      if (error instanceof StoreError) throw error;
      throw new StoreError("invalid", error.message);
    } finally {
      changing = false;
    }
  }

  function forgetSecrets() {
    let left = true;
    try {
      keyring.remove(SLACK_SECRETS);
      // The keyring tool does not say when it could not remove an entry.
      left = keyring.read(SLACK_SECRETS) !== null;
    } catch (error) {
      log(`the keyring did not answer: ${error.message}`);
    }
    if (left)
      throw new StoreError(
        "conflict",
        `The tokens may still be in this host's keyring. Unlock it and disconnect again, or first remove the entry ${SLACK_SECRETS} there.`,
      );
  }

  /** The bridge's agent can still write: nobody disabled or lowered it. */
  function agentCanWrite(id) {
    const agent = store.getMember(id);
    return agent?.status === "active" && agent.role === "write";
  }

  function status(bridge) {
    if (bridge.problem || !agentCanWrite(bridge.settings.agentId))
      return "stopped";
    if (bridge.settings.paused) return "paused";
    return bridge.online ? "connected" : "connecting";
  }

  return {
    /** Run what is connected. `url` is where this front listens. */
    start(url) {
      frontUrl = url;
      if (!existsSync(file)) return;
      try {
        run();
      } catch (error) {
        log(`the Slack bridge did not start: ${error.message}`);
      }
    },

    /** What the page shows; `full` adds what only write members see. */
    list({ full }) {
      const connections = [];
      if (slack) {
        const { team, people, agentId } = slack.settings;
        const problem =
          slack.problem ?? (agentCanWrite(agentId) ? null : "agent_key");
        connections.push({
          id: "slack",
          status: status(slack),
          team: team.name,
          ...(full
            ? {
                people: Array.isArray(people)
                  ? people.map((p) => p.name)
                  : people,
                problem,
              }
            : {}),
        });
      } else if (existsSync(file)) {
        connections.push({
          id: "slack",
          status: "stopped",
          team: "",
          ...(full ? { people: [], problem: "queue" } : {}),
        });
      }
      return {
        connections,
        ...(full
          ? { keyring_missing: keyringMissing, slack_app_url: SLACK_APP_URL }
          : {}),
      };
    },

    connect: ({ bot_token: bot, app_token: app, people }) =>
      exclusively(async () => {
        if (!keyring) throw new StoreError("conflict", keyringMissing);
        if (existsSync(file))
          throw new StoreError("conflict", "Slack is already connected.");
        const botToken = String(bot ?? "").trim();
        const appToken = String(app ?? "").trim();
        const wanted = readPeople(people);
        const { team, botId } = await checkSlackTokens(call, {
          botToken,
          appToken,
        });
        const allowed = await resolvePeople(botToken, wanted);
        const { member, secret } = store.createAgent({
          name: SLACK_AGENT,
          role: "write",
        });
        try {
          keyring.write(
            SLACK_SECRETS,
            // The agent's id too: disconnecting must find it without the queue.
            JSON.stringify({
              botToken,
              appToken,
              agentKey: secret,
              agentId: member.id,
            }),
          );
          const queue = openQueue({ file });
          queue.setSettings({
            team,
            botId,
            agentId: member.id,
            people: allowed,
            paused: false,
          });
          queue.close();
          run();
        } catch (error) {
          store.updateMember(member.id, { status: "disabled" });
          rmSync(file, { force: true });
          forgetSecrets();
          throw error;
        }
        return { agent: member.id, team: team.name, people: allowed };
      }),

    /** Change who can use it, or pause and resume. Resolves with the change. */
    update: ({ people, paused }) =>
      exclusively(async () => {
        if (!slack)
          throw new StoreError("not_found", "Slack is not connected.");
        const changes = {};
        if (people !== undefined)
          changes.people = await resolvePeople(
            readSecrets()?.botToken,
            readPeople(people),
          );
        if (typeof paused === "boolean") changes.paused = paused;
        change(changes);
        slack.wake?.();
        return changes;
      }),

    /** Stop the bridge and delete its tokens, key and queue. */
    disconnect: () =>
      exclusively(async () => {
        if (!slack && !existsSync(file))
          throw new StoreError("not_found", "Slack is not connected.");
        const agentId = slack?.settings.agentId ?? readSecrets()?.agentId;
        await stop();
        if (agentId && store.getMember(agentId))
          store.updateMember(agentId, { status: "disabled" });
        // The file goes last: while it is there, this can be tried again.
        forgetSecrets();
        for (const suffix of ["", "-wal", "-shm"])
          rmSync(`${file}${suffix}`, { force: true });
      }),

    stop,
  };
}
