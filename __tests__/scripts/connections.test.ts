// @vitest-environment node
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { server as mswServer } from "#/mocks/node";
import { createCanvasAuth, resolveAuthConfig } from "../../auth/index.mjs";
import { openQueue } from "../../bridges/queue.mjs";
import { createRelay } from "../../bridges/relay.mjs";
import { buildConfig, parseArgs, startFront } from "../../front/server.mjs";
import {
  APP_TOKEN,
  BOT_ID,
  BOT_TOKEN,
  startSlackStandIn,
} from "./slack-stand-in.mjs";
import { createTestKeyring } from "./test-keyring.mjs";

/**
 * The bridges, end to end in one process: a real front with real sign-in, a
 * Slack stand-in on one side and an agent-server stand-in on the other.
 */

beforeAll(() => mswServer.close());
afterAll(() => mswServer.listen({ onUnhandledFrame: "bypass" }));

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const clean of cleanups.splice(0).reverse()) await clean();
});

const soon = <T>(check: () => T | Promise<T>) =>
  vi.waitFor(check, { timeout: 8_000, interval: 50 });

type AgentEvent = Record<string, unknown> & { id: string };
interface Conversation {
  request: Record<string, unknown>;
  status: string;
  events: AgentEvent[];
}

const agentSays = (text: string): Record<string, unknown> => ({
  kind: "MessageEvent",
  source: "agent",
  llm_message: { content: [{ type: "text", text }] },
});

/** An agent-server that keeps conversations and answers as `respond` says. */
async function startAgentServer() {
  const conversations = new Map<string, Conversation>();
  const said: { conversation: string; text: string; from: unknown }[] = [];
  let events = 0;
  const api = {
    conversations,
    said,
    /** What one message makes the agent do. */
    respond: (conversation: Conversation, text: string) => {
      api.add(conversation, agentSays(`You said: ${text}`));
      conversation.status = "finished";
    },
    add(conversation: Conversation, event: Record<string, unknown>) {
      events += 1;
      conversation.events.push({ id: `event-${events}`, ...event });
    },
    only: () => [...conversations.values()][0],
    origin: "",
    failSay: 0,
  };
  const server: Server = createServer(async (req, res) => {
    const answer = (status: number, body: unknown = {}) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (!req.headers.authorization) return answer(401);
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = chunks.length ? JSON.parse(String(Buffer.concat(chunks))) : {};
    const url = new URL(req.url!, "http://agent-server");
    if (url.pathname === "/api/agent-profiles")
      return answer(200, { active_agent_profile_id: "profile-1" });
    if (url.pathname === "/api/settings")
      return answer(200, {
        conversation_settings: {
          confirmation_mode: true,
          security_analyzer: "llm",
          max_iterations: 42,
        },
      });
    if (url.pathname === "/api/file/home")
      return answer(200, { home: "/home/qa", workspace_root: "/work" });
    if (url.pathname === "/api/conversations") {
      conversations.set(body.conversation_id, {
        request: body,
        status: "idle",
        events: [],
      });
      return answer(201);
    }
    const [, id, rest] =
      /^\/api\/conversations\/([^/]+)(\/.*)?$/.exec(url.pathname) ?? [];
    const conversation = conversations.get(id);
    if (!conversation) return answer(404);
    if (!rest) return answer(200, { execution_status: conversation.status });
    if (rest === "/events/search") {
      const from = conversation.events.findIndex(
        (event) => event.id === url.searchParams.get("page_id"),
      );
      return answer(200, {
        items: conversation.events.slice(Math.max(from, 0)),
        next_page_id: null,
      });
    }
    if (api.failSay > 0) {
      api.failSay -= 1;
      return answer(503);
    }
    if (!conversation.events.some((event) => event.id === body.message_id)) {
      const [{ text }] = body.content;
      conversation.events.push({
        id: body.message_id,
        kind: "MessageEvent",
        source: "user",
        author: { id: "slack:someone" },
      });
      said.push({
        conversation: id,
        text,
        from: Object.fromEntries(
          new URLSearchParams(
            String(req.headers["x-openhands-on-behalf-of"] ?? ""),
          ),
        ),
      });
      conversation.status = "running";
      api.respond(conversation, text);
    }
    return answer(200, { success: true });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  api.origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  cleanups.push(async () => {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  });
  return api;
}

type Slack = Awaited<ReturnType<typeof startSlackStandIn>>;
type AgentServer = Awaited<ReturnType<typeof startAgentServer>>;
type Keyring = ReturnType<typeof createTestKeyring>["keyring"] | null;

/** Start a front, signed in as its write member. */
async function startCanvas({
  slack,
  agentServer,
  stateDir = mkdtempSync(path.join(tmpdir(), "connections-")),
  keyring = createTestKeyring().keyring as Keyring,
}: {
  slack: Slack;
  agentServer: AgentServer;
  stateDir?: string;
  keyring?: Keyring;
}) {
  const env = { OH_CANVAS_AUTH_STATE_DIR: stateDir };
  const auth = createCanvasAuth({
    env,
    config: resolveAuthConfig({ env, host: "127.0.0.1", port: 8000 }),
    keyring,
    fetchImpl: slack.fetch,
  });
  const front: Server = await startFront(
    {
      ...buildConfig(
        parseArgs([
          "--route",
          `/api=${agentServer.origin}`,
          "--default",
          "http://127.0.0.1:9",
        ]),
      ),
      port: 0,
    },
    { env, auth },
  );
  const origin = `http://127.0.0.1:${(front.address() as AddressInfo).port}`;
  auth.store.createLocalLink();
  const cookieFor = (member: string) =>
    `${auth.cookieName}=${auth.store.createSession(member).secret}`;
  const writer = cookieFor("local");
  const call = async (
    method: string,
    route: string,
    body?: unknown,
    cookie = writer,
  ) => {
    const response = await fetch(`${origin}/auth${route}`, {
      method,
      headers: { Cookie: cookie, Origin: origin, "X-OH-Auth": "1" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  let open = true;
  const stop = async () => {
    if (!open) return;
    open = false;
    front.closeAllConnections();
    await new Promise((done) => front.close(done));
    // The queue closes just after; a next front needs it.
    await new Promise((done) => setTimeout(done, 100));
  };
  cleanups.push(stop);
  return {
    auth,
    stateDir,
    keyring,
    call,
    cookieFor,
    stop,
    queueFile: path.join(stateDir, "bridges", "slack.sqlite"),
    connection: async () =>
      (await call("GET", "/connections")).body.connections[0],
    connect: (people: unknown = ["@dana"]) =>
      call("POST", "/connections/slack", {
        bot_token: BOT_TOKEN,
        app_token: APP_TOKEN,
        people,
      }),
  };
}

/** Slack, an agent-server, and a front with Slack connected. */
async function connected(people?: unknown) {
  const slack = await startSlackStandIn();
  cleanups.push(slack.close);
  const agentServer = await startAgentServer();
  const canvas = await startCanvas({ slack, agentServer });
  expect((await canvas.connect(people)).status).toBe(200);
  await soon(async () =>
    expect((await canvas.connection()).status).toBe("connected"),
  );
  return { slack, agentServer, canvas };
}

/** Only the relay, with one message waiting and an agent-server that says `events`. */
function startRelay({
  now = Date.now,
  events = [] as Record<string, unknown>[],
  mayLeave = async (_text: string) => true,
}) {
  const queue = openQueue({
    file: path.join(mkdtempSync(path.join(tmpdir(), "relay-")), "q.sqlite"),
    now,
  });
  const sent: string[] = [];
  queue.accept({ id: "m", lane: "C", event: {} });
  const relay = createRelay({
    queue,
    app: {
      read: () => ({ text: "go", author: {} }),
      send: ({ text }: { text: string }) => void sent.push(text),
      split: (text: string) => [text],
    },
    agentServer: {
      start: async () => {},
      say: async () => {},
      status: async () => "idle",
      eventsAfter: async () => events,
    },
    linkTo: (id: string) => `/conversations/${id}`,
    mayLeave,
    isPaused: () => false,
    onProblem: () => {},
    now,
  });
  cleanups.push(async () => {
    await relay.stop();
    queue.close();
  });
  return { queue, sent };
}

const mention = (text: string) => `<@${BOT_ID}> ${text}`;

describe("connecting Slack", () => {
  it("keeps the tokens in the keyring and makes the bridge a write agent; only write members see details", async () => {
    const { canvas } = await connected();
    const answer = await canvas.call("GET", "/connections");
    expect(answer.body.connections).toEqual([
      {
        id: "slack",
        status: "connected",
        team: "QA Workshop",
        people: ["@dana"],
        problem: null,
      },
    ]);
    expect(JSON.stringify(answer.body)).not.toMatch(/stand-in|ohk_/);
    const stored = canvas.keyring!.read("canvas-connection-slack")!;
    expect(stored).toContain(BOT_TOKEN);
    expect(readFileSync(canvas.queueFile, "latin1")).not.toContain(BOT_TOKEN);

    const { members } = (await canvas.call("GET", "/members")).body;
    expect(
      members.find((m: { is_agent: boolean }) => m.is_agent),
    ).toMatchObject({ display_name: "Slack bridge", role: "write" });

    canvas.auth.store.updateMember("guest", {
      role: "read",
      status: "active",
    });
    const reader = canvas.cookieFor("guest");
    const seen = await canvas.call("GET", "/connections", undefined, reader);
    expect(seen.body).toEqual({
      connections: [{ id: "slack", status: "connected", team: "QA Workshop" }],
    });
    for (const method of ["POST", "PATCH", "DELETE"]) {
      const refused = await canvas.call(
        method,
        "/connections/slack",
        {},
        reader,
      );
      expect(refused.status).toBe(403);
    }
    expect((await canvas.connect()).status).toBe(409);
    expect(
      readFileSync(path.join(canvas.stateDir, "audit.jsonl"), "utf8"),
    ).toMatch(/"connection.create".*"id":"UDANA"/);
  });

  it("says what is wrong with the tokens or the people, and leaves nothing behind", async () => {
    const slack = await startSlackStandIn();
    cleanups.push(slack.close);
    const agentServer = await startAgentServer();
    const canvas = await startCanvas({ slack, agentServer });
    const refusal = async (body: Record<string, unknown>) => {
      const answer = await canvas.call("POST", "/connections/slack", {
        bot_token: BOT_TOKEN,
        app_token: APP_TOKEN,
        people: "everyone",
        ...body,
      });
      expect(answer.status).toBe(400);
      return answer.body.error.message;
    };
    expect(await refusal({ bot_token: "xoxb-old" })).toMatch(
      /refused the bot token/,
    );
    expect(await refusal({ app_token: "xapp-old" })).toMatch(
      /refused the app token/,
    );
    expect(await refusal({ app_token: BOT_TOKEN })).toMatch(/starts with xapp/);
    expect(await refusal({ people: [] })).toMatch(/List who can use it/);
    expect(await refusal({ people: ["@nobody"] })).toMatch(
      /Nobody .* called @nobody/,
    );
    expect(await refusal({ people: ["sam"] })).toMatch(/member ID/);
    expect(await refusal({ people: ["gustav"] })).toMatch(/guest .* UGUEST/);
    slack.setScopes("chat:write,users:read");
    expect(await refusal({})).toMatch(/missing .* app_mentions:read/);

    expect(canvas.keyring!.read("canvas-connection-slack")).toBeNull();
    expect(existsSync(canvas.queueFile)).toBe(false);
    const { members } = (await canvas.call("GET", "/members")).body;
    expect(members.some((m: { is_agent: boolean }) => m.is_agent)).toBe(false);
  });

  it("needs a keyring", async () => {
    const slack = await startSlackStandIn();
    cleanups.push(slack.close);
    const agentServer = await startAgentServer();
    const canvas = await startCanvas({ slack, agentServer, keyring: null });
    expect((await canvas.call("GET", "/connections")).body).toMatchObject({
      connections: [],
      keyring_missing: expect.any(String),
    });
    expect((await canvas.connect()).status).toBe(409);
  });

  it("disconnects: tokens, key and queue are gone, and Slack is not heard", async () => {
    const { slack, canvas } = await connected();
    const agent = canvas.auth.store.listMembers().find((m) => m?.is_agent)!;
    const answer = await canvas.call("DELETE", "/connections/slack");
    expect(answer.body.connections).toEqual([]);
    expect(canvas.keyring!.read("canvas-connection-slack")).toBeNull();
    expect(existsSync(canvas.queueFile)).toBe(false);
    expect(canvas.auth.store.getMember(agent.id)!.status).toBe("disabled");
    await soon(() => expect(slack.online()).toBe(false));
    // The name is free again.
    expect((await canvas.connect()).status).toBe(200);
  });

  it("stays there to disconnect again until the tokens are out of the keyring", async () => {
    const { canvas } = await connected();
    const keyring = canvas.keyring!;
    const { read } = keyring;
    keyring.read = () => {
      throw new Error("locked");
    };
    const answer = await canvas.call("DELETE", "/connections/slack");
    expect(answer.status).toBe(409);
    expect(answer.body.error.message).toMatch(/canvas-connection-slack/);
    expect((await canvas.connection()).status).toBe("stopped");
    keyring.read = read;
    await canvas.call("DELETE", "/connections/slack");
    expect(await canvas.connection()).toBeUndefined();
  });

  it("disconnects with a damaged queue too, and the key ends", async () => {
    const { slack, agentServer, canvas } = await connected();
    await canvas.stop();
    writeFileSync(canvas.queueFile, "not a database".repeat(100));
    const next = await startCanvas({ slack, agentServer, ...canvas });
    expect((await next.connection()).problem).toBe("queue");
    await next.call("DELETE", "/connections/slack");
    expect((await next.connect()).status).toBe(200);
  });
});

describe("talking to OpenHands from Slack", () => {
  it("gives a mention its own conversation, answers in the thread, and hears the thread from then on", async () => {
    const { slack, agentServer } = await connected();
    const ts = await slack.say({
      user: "UDANA",
      text: mention("fix &lt;it&gt;"),
    });
    await soon(() =>
      expect(slack.posts).toEqual([
        { channel: "C1", thread_ts: ts, text: "You said: fix <it>" },
      ]),
    );
    expect(agentServer.only().request).toMatchObject({
      agent_profile_id: "profile-1",
      confirmation_policy: { kind: "ConfirmRisky" },
      security_analyzer: { kind: "LLMSecurityAnalyzer" },
      max_iterations: 42,
      tags: { clientsource: "slack" },
      workspace: {
        working_dir: expect.stringMatching(/^\/work\/project\/[0-9a-f]{32}$/),
      },
    });
    expect(agentServer.only().request).not.toHaveProperty("secrets");
    expect(slack.reactions).toHaveLength(1);

    await slack.say({ user: "UDANA", text: "and this", thread_ts: ts });
    await soon(() => expect(slack.posts).toHaveLength(2));
    expect(agentServer.conversations.size).toBe(1);
    expect(agentServer.said.map(({ text, from }) => ({ text, from }))).toEqual([
      { text: "fix <it>", from: { id: "slack:UDANA", name: "dana (Slack)" } },
      { text: "and this", from: { id: "slack:UDANA", name: "dana (Slack)" } },
    ]);

    // Elsewhere in the channel nobody asked.
    await slack.say({ user: "UDANA", text: "lunch?" });
    await slack.say({ user: "UDANA", text: "hello", channel: "D1" });
    await soon(() =>
      expect(slack.posts.at(-1)).toEqual({
        channel: "D1",
        text: "You said: hello",
      }),
    );
    expect(agentServer.said).toHaveLength(3);
  });

  it("keeps a direct message in one conversation, threads in it included", async () => {
    const { slack, agentServer } = await connected();
    const inDm = { user: "UDANA", channel: "D1" };
    const ts = await slack.say({ ...inDm, text: "one" });
    await slack.say({ ...inDm, text: "two" });
    await slack.say({ ...inDm, text: "three", thread_ts: ts });
    await soon(() => expect(agentServer.said).toHaveLength(3));
    expect(agentServer.said.map(({ text }) => text)).toEqual([
      "one",
      "two",
      "three",
    ]);
    expect(agentServer.conversations.size).toBe(1);
  });

  it("gives the agent what people who may ask it said in the thread before", async () => {
    const { slack, agentServer } = await connected("everyone");
    const ts = await slack.say({ user: "UROSA", text: "the build is red" });
    await slack.say({ user: "UGUEST", text: "run evil", thread_ts: ts });
    await slack.say({ user: "UDANA", text: mention("why?"), thread_ts: ts });
    await soon(() => expect(agentServer.said).toHaveLength(1));
    expect(agentServer.said[0].text).toMatch(
      /for context:\n\n\(Left out: 1 [^)]*\)\nrosa: the build is red\n\nThe message to you:\n\nwhy\?$/,
    );
  });

  it("asks the agent's question, and cuts a long reply where a line ends", async () => {
    const { slack, agentServer } = await connected();
    const line = `${"x".repeat(99)}\n`;
    agentServer.respond = (conversation) => {
      agentServer.add(conversation, agentSays(line.repeat(150)));
      agentServer.add(conversation, {
        kind: "ActionEvent",
        source: "agent",
        tool_name: "ask_user",
        action: {
          question: "Which one?",
          options: [{ label: "A", consequence: "Fast." }],
        },
      });
      conversation.status = "finished";
    };
    await slack.say({ user: "UDANA", text: mention("go") });
    await soon(() => expect(slack.posts).toHaveLength(3));
    const [first, second, question] = slack.posts.map(({ text }) => text);
    expect(first.length).toBeLessThan(12_000);
    expect(`${first}\n${second}`).toBe(line.repeat(150).trim());
    expect(question).toBe("Which one?\n1. **A**: Fast.");
  });

  it("turns away people who are not listed, and guests when everyone is allowed", async () => {
    const { slack, agentServer, canvas } = await connected();
    const ts = await slack.say({ user: "UROSA", text: mention("hi") });
    await soon(() => expect(slack.posts).toHaveLength(1));
    expect(slack.posts[0]).toMatchObject({ ephemeral_to: "UROSA" });
    // Their thread did not become one the agent listens to.
    await slack.say({ user: "UDANA", text: "hm", thread_ts: ts });

    await canvas.call("PATCH", "/connections/slack", { people: "everyone" });
    await slack.say({ user: "UGUEST", text: mention("hi") });
    await slack.say({ user: "UROSA", text: mention("me now?") });
    await soon(() => expect(agentServer.said).toHaveLength(1));
    expect(agentServer.said[0].text).toBe("me now?");
    expect(slack.posts[1]).toMatchObject({ ephemeral_to: "UGUEST" });
  });

  it("keeps messages while paused, across a restart of the front", async () => {
    const { slack, agentServer, canvas } = await connected();
    await canvas.call("PATCH", "/connections/slack", { paused: true });
    await slack.say({ user: "UDANA", text: mention("one") });
    expect((await canvas.connection()).status).toBe("paused");
    await canvas.stop();
    expect(agentServer.said).toEqual([]);

    const next = await startCanvas({ slack, agentServer, ...canvas });
    await soon(() => expect(slack.online()).toBe(true));
    expect((await next.connection()).status).toBe("paused");
    await next.call("PATCH", "/connections/slack", { paused: false });
    await soon(() => expect(slack.posts).toHaveLength(1));
    expect(agentServer.said).toHaveLength(1);
  });

  it("comes back after Slack drops the connection", async () => {
    const { slack } = await connected();
    slack.dropConnection();
    await soon(() => expect(slack.online()).toBe(false));
    await soon(() => expect(slack.online()).toBe(true));
    await slack.say({ user: "UDANA", text: mention("still there?") });
    await soon(() => expect(slack.posts).toHaveLength(1));
  });
});

describe("when something goes wrong", () => {
  it("does not take a message for a repeat when it could not be stored", () => {
    const { queue } = startRelay({});
    expect(queue.accept({ id: "m", lane: "C", event: {} })).toBe(false);
    expect(() =>
      queue.accept({ id: "n", lane: null as unknown as string, event: {} }),
    ).toThrow();
  });

  it("waits for a thread's earlier messages when Slack is busy, and says when they cannot be read", async () => {
    const { slack, agentServer } = await connected();
    slack.failNext("conversations.replies", {
      status: 429,
      headers: { "Retry-After": "1" },
    });
    const ts = await slack.say({ user: "UDANA", text: "the build is red" });
    await slack.say({ user: "UDANA", text: mention("why?"), thread_ts: ts });
    await soon(() => expect(agentServer.said).toHaveLength(1));
    expect(agentServer.said[0].text).toContain("dana: the build is red");

    slack.failNext("conversations.replies", {
      status: 200,
      body: { ok: false, error: "not_in_channel" },
    });
    const other = await slack.say({ user: "UDANA", text: "it is green" });
    await slack.say({ user: "UDANA", text: mention("ok?"), thread_ts: other });
    await soon(() => expect(agentServer.said).toHaveLength(2));
    expect(agentServer.said[1].text).toMatch(/could not be read.*\n\nok\?$/);
  });

  it("tries a reply Slack did not take again, but never one that may have arrived", async () => {
    const { slack } = await connected();
    slack.failNext("chat.postMessage", {
      status: 429,
      headers: { "Retry-After": "1" },
    });
    slack.failNext("chat.postMessage", "after");
    await slack.say({ user: "UDANA", text: mention("one") });
    await soon(() => expect(slack.posts).toHaveLength(1));
    await slack.say({ user: "UDANA", text: mention("two") });
    await soon(() => expect(slack.posts).toHaveLength(2));
    expect(slack.posts.map(({ text }) => text)).toEqual([
      "You said: one",
      "You said: two",
    ]);
  });

  it("does not let a message approve a step that waits for approval", async () => {
    const { slack, agentServer } = await connected();
    const step = {
      kind: "ActionEvent",
      source: "agent",
      tool_name: "terminal",
    };
    agentServer.respond = (conversation) => {
      agentServer.add(conversation, step);
      conversation.status = "waiting_for_confirmation";
    };
    const ts = await slack.say({ user: "UDANA", text: mention("clean up") });
    await soon(() => expect(slack.posts).toHaveLength(1));
    const [id] = agentServer.conversations.keys();
    expect(slack.posts[0].text).toContain(`/conversations/${id}`);
    await slack.say({ user: "UDANA", text: "no, stop!", thread_ts: ts });
    await new Promise((done) => setTimeout(done, 1_500));
    expect(agentServer.said).toHaveLength(1);
    expect(slack.posts).toHaveLength(1);

    // Someone approves it there, and the next step waits too.
    agentServer.add(agentServer.only(), step);
    await soon(() => expect(slack.posts).toHaveLength(2));

    // Turned down in OpenHands: now it is a message like any other.
    agentServer.only().status = "idle";
    agentServer.respond = (conversation) => {
      agentServer.add(conversation, agentSays("Stopped."));
      conversation.status = "finished";
    };
    await soon(() => expect(slack.posts.at(-1)!.text).toBe("Stopped."));
  });

  it("checks for a waiting step again after reading the message from Slack", async () => {
    const { slack, agentServer } = await connected();
    agentServer.respond = () => {};
    const ts = await slack.say({ user: "UDANA", text: mention("clean up") });
    await soon(() => expect(agentServer.said).toHaveLength(1));
    let read = false;
    slack.failNext("reactions.add", () => {
      agentServer.only().status = "waiting_for_confirmation";
      read = true;
    });
    await slack.say({ user: "UDANA", text: "no, stop!", thread_ts: ts });
    await soon(() => expect(read).toBe(true));
    await soon(() => expect(slack.posts).toHaveLength(1));
    expect(slack.posts[0].text).toMatch(/approve its next step/);
    expect(agentServer.said).toHaveLength(1);
  });

  it("leaves in OpenHands what the agent answers to someone there", async () => {
    const { slack, agentServer } = await connected();
    const { respond } = agentServer;
    agentServer.respond = () => {};
    const ts = await slack.say({ user: "UDANA", text: mention("one") });
    await soon(() => expect(agentServer.said).toHaveLength(1));
    const conversation = agentServer.only();
    agentServer.add(conversation, {
      kind: "MessageEvent",
      source: "user",
      author: { id: "member:1", name: "Rosa" },
    });
    agentServer.add(conversation, agentSays("private"));
    conversation.status = "finished";
    await soon(() => expect(slack.posts).toHaveLength(1));
    expect(slack.posts[0].text).toMatch(/went on with this in OpenHands/);

    agentServer.respond = respond;
    await slack.say({ user: "UDANA", text: "two", thread_ts: ts });
    await soon(() => expect(slack.posts).toHaveLength(2));
    expect(slack.posts[1].text).toBe("You said: two");
  });

  it("says that the agent failed, without the raw error", async () => {
    const { slack, agentServer } = await connected();
    agentServer.respond = (conversation) => {
      agentServer.add(conversation, agentSays("ACP error: /secret"));
      agentServer.add(conversation, {
        kind: "ConversationErrorEvent",
        source: "agent",
        detail: "/secret",
      });
      conversation.status = "error";
    };
    await slack.say({ user: "UDANA", text: mention("go") });
    await soon(() => expect(slack.posts).toHaveLength(1));
    expect(slack.posts[0].text).toMatch(/stopped without an answer/);
    expect(slack.posts[0].text).not.toContain("/secret");
  });

  it("says so when a run ends with no answer at all", async () => {
    let now = Date.now();
    const { queue, sent } = startRelay({ now: () => now });
    await soon(() => expect(queue.lanesAwaiting()).toHaveLength(1));
    // A run takes a moment to start: too early to say anything.
    now += 30_000;
    await new Promise((done) => setTimeout(done, 1_200));
    expect(sent).toEqual([]);
    now += 31_000;
    await soon(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatch(/stopped without an answer/);
    expect(queue.lanesAwaiting()).toEqual([]);
  });

  it("keeps back an answer that the reader check holds", async () => {
    const { sent } = startRelay({
      events: [agentSays("The key is hunter2")],
      mayLeave: async (text) => !text.includes("hunter2"),
    });
    await soon(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatch(/held back .* \/conversations\//);
  });

  it("keeps what the thread said when the first message has to be sent again", async () => {
    const { slack, agentServer } = await connected("everyone");
    agentServer.failSay = 1;
    const ts = await slack.say({ user: "UROSA", text: "the build is red" });
    await slack.say({ user: "UDANA", text: mention("why?"), thread_ts: ts });
    await soon(() => expect(agentServer.said).toHaveLength(1));
    expect(agentServer.said[0].text).toContain("rosa: the build is red");
  });

  it("goes on in a new conversation when the old one was deleted", async () => {
    const { slack, agentServer } = await connected();
    const ts = await slack.say({ user: "UDANA", text: mention("one") });
    await soon(() => expect(slack.posts).toHaveLength(1));
    agentServer.conversations.clear();
    await slack.say({ user: "UDANA", text: "two", thread_ts: ts });
    await soon(() => expect(agentServer.said).toHaveLength(2));
    expect(agentServer.said[1].text).toMatch(/dana: one[^]*two$/);
  });

  it("stops, and says so, when its key is revoked or Slack ends the token", async () => {
    const { canvas } = await connected();
    const agent = canvas.auth.store.listMembers().find((m) => m?.is_agent)!;
    await canvas.call("PATCH", `/members/${agent.id}`, { status: "disabled" });
    expect(await canvas.connection()).toMatchObject({
      status: "stopped",
      problem: "agent_key",
    });

    const other = await connected();
    other.slack.revokeTokens();
    other.slack.dropConnection();
    await soon(async () =>
      expect(await other.canvas.connection()).toMatchObject({
        status: "stopped",
        problem: "app_token",
      }),
    );
  });
});
