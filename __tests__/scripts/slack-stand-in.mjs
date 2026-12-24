/**
 * Stand-in for one Slack workspace: the Web API methods the Slack bridge
 * (bridges/slack.mjs) calls, and a Socket Mode connection to send it events.
 * Used by connections.test.ts and by the verify-openhands fixture
 * slack-standin.mjs.
 */

import { createServer } from "node:http";
import { WebSocketServer } from "ws";

export const BOT_TOKEN = "xoxb-stand-in";
export const APP_TOKEN = "xapp-stand-in";
export const BOT_ID = "UBOT";
const TEAM = { id: "TQA", name: "QA Workshop" };
export const SCOPES =
  "app_mentions:read,channels:history,chat:write,groups:history,im:history,reactions:write,users:read";

const person = (id, name, extra = {}) => ({
  id,
  name,
  team_id: TEAM.id,
  profile: { display_name: name, real_name: `${name} Example` },
  ...extra,
});
const USERS = [
  person("UDANA", "dana"),
  person("UROSA", "rosa"),
  person("UGUEST", "gustav", { is_restricted: true }),
  person("UTWIN1", "sam"),
  person("UTWIN2", "Sam"),
  person(BOT_ID, "openhands", { is_bot: true }),
];

export async function startSlackStandIn({ port = 0 } = {}) {
  /** Messages the bridge posted: { channel, thread_ts, text, ephemeral_to } */
  const posts = [];
  const reactions = [];
  /** Everything said in channels, for conversations.replies. */
  const history = [];
  /** Answers to give instead, once each, by method. */
  const faults = new Map();
  let scopes = SCOPES;
  let revoked = false;
  let clock = 1_700_000_000;
  let envelope = 0;
  const acks = new Map();

  const methods = {
    "auth.test": () => ({
      team: TEAM.name,
      team_id: TEAM.id,
      user_id: BOT_ID,
    }),
    "apps.connections.open": () => ({
      url: `ws://127.0.0.1:${server.address().port}/link`,
    }),
    "users.list": () => ({ members: USERS }),
    "users.info": ({ user }) => {
      const found = USERS.find(({ id }) => id === user);
      return found ? { user: found } : { error: "user_not_found" };
    },
    "conversations.replies": ({ channel, ts, latest }) => ({
      messages: history.filter(
        (m) =>
          m.channel === channel &&
          (m.ts === ts || m.thread_ts === ts) &&
          m.ts < latest,
      ),
    }),
    "reactions.add": (params) => {
      reactions.push(params);
      return {};
    },
    "chat.postMessage": ({ channel, thread_ts, markdown_text: text }) => {
      posts.push({ channel, thread_ts, text });
      return { ts: String(clock++) };
    },
    "chat.postEphemeral": ({ channel, user, text }) => {
      posts.push({ channel, ephemeral_to: user, text });
      return {};
    },
  };

  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks).toString("utf8");
    const answer = (status, value, headers = {}) => {
      res.writeHead(status, { "Content-Type": "application/json", ...headers });
      res.end(JSON.stringify(value));
    };
    // For the verify fixture, which runs this in another process.
    if (req.url === "/control/say") {
      answer(200, { ts: await slack.say(JSON.parse(body)) });
      return;
    }
    if (req.url === "/control/posts") {
      answer(200, { posts, reactions });
      return;
    }
    const method = req.url.replace(/^\/api\//, "");
    const token = method === "apps.connections.open" ? APP_TOKEN : BOT_TOKEN;
    if (revoked || req.headers.authorization !== `Bearer ${token}`) {
      answer(200, { ok: false, error: "invalid_auth" });
      return;
    }
    const params = Object.fromEntries(new URLSearchParams(body));
    const fault = faults.get(method)?.shift();
    if (fault === "after") {
      // Done, but the answer is lost on the way back.
      methods[method](params);
      req.socket.destroy();
      return;
    }
    if (fault) {
      answer(fault.status, fault.body ?? {}, fault.headers);
      return;
    }
    const result = methods[method]?.(params) ?? { error: "unknown_method" };
    answer(200, { ok: !result.error, ...result }, { "x-oauth-scopes": scopes });
  });
  const sockets = new WebSocketServer({ server, path: "/link" });
  sockets.on("connection", (ws) => {
    ws.send(JSON.stringify({ type: "hello" }));
    ws.on("message", (data) => {
      const { envelope_id: id } = JSON.parse(data.toString());
      acks.get(id)?.();
      acks.delete(id);
    });
  });
  await new Promise((done) => server.listen(port, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${server.address().port}`;

  const slack = {
    origin,
    posts,
    reactions,
    history,
    setScopes: (value) => (scopes = value),
    revokeTokens: () => (revoked = true),
    /** Make the next call of a method answer this, or "after" (lost answer). */
    failNext(method, fault) {
      faults.set(method, [...(faults.get(method) ?? []), fault]);
    },
    /** `fetch` with Slack's address swapped for the stand-in's. */
    fetch: (url, init) =>
      fetch(
        String(url).replace("https://slack.com/api", `${origin}/api`),
        init,
      ),
    online: () => sockets.clients.size > 0,
    dropConnection: () => sockets.clients.forEach((ws) => ws.terminate()),
    /**
     * Someone says something. Slack sends a channel mention twice, as
     * app_mention and as message. Resolves with its ts once acknowledged.
     *
     * @param {{ user: string, text: string, channel?: string, thread_ts?: string, [key: string]: unknown }} message
     * @returns {Promise<string>}
     */
    async say({ user, text, channel = "C1", thread_ts, ...extra }) {
      const event = {
        user,
        text,
        channel,
        ts: String(clock++),
        ...(thread_ts ? { thread_ts } : {}),
        ...extra,
      };
      history.push(event);
      const types = text.includes(`<@${BOT_ID}>`)
        ? ["app_mention", "message"]
        : ["message"];
      for (const type of types) await slack.deliver({ ...event, type });
      return event.ts;
    },
    deliver: (event) =>
      new Promise((resolve) => {
        const id = `env-${envelope++}`;
        acks.set(id, resolve);
        const [ws] = sockets.clients;
        ws.send(
          JSON.stringify({
            type: "events_api",
            envelope_id: id,
            payload: { team_id: TEAM.id, event },
          }),
        );
      }),
    async close() {
      sockets.clients.forEach((ws) => ws.terminate());
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
    },
  };
  return slack;
}
