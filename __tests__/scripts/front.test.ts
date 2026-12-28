// @vitest-environment node
import { mkdtempSync } from "node:fs";
import {
  Agent as HttpAgent,
  createServer,
  get,
  type IncomingMessage,
  type Server,
} from "node:http";
import { connect as netConnect, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { server as mswServer } from "#/mocks/node";

import {
  buildConfig,
  openGuardedAgent,
  parseArgs,
  startFront,
} from "../../front/server.mjs";
import { WebSocket, WebSocketServer } from "ws";
import { createExitFilter, decisionModel } from "../../auth/exit-filter.mjs";
import { createCanvasAuth, resolveAuthConfig } from "../../auth/index.mjs";
import { openMemberStore } from "../../auth/store.mjs";
import {
  agentServerTrust,
  FRONT_SCRIPT,
  frontEnv,
  localSignInLink,
} from "../../front/launch.mjs";

/** A fresh state directory whose Guest a write member has turned on. */
function guestOnStateDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "front-"));
  const store = openMemberStore({ dir });
  store.ensureGuest();
  store.updateMember("guest", { role: "read", status: "active" });
  store.close();
  return dir;
}

// Real sockets to real local servers: no request mocking here.
beforeAll(() => mswServer.close());
afterAll(() => mswServer.listen({ onUnhandledFrame: "bypass" }));

const loopbackHost = "127.0.0.1";

type Seen = {
  upstream: string;
  url: string;
  cookie?: string;
  authorization?: string;
};

function listen(server: Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, loopbackHost, () =>
      resolve((server.address() as AddressInfo).port),
    );
  });
}

function close(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections?.();
  });
}

/** An upstream that records what reached it and refuses sockets. */
function recordingUpstream(name: string, seen: Seen[]): Server {
  const record = (req: IncomingMessage) =>
    seen.push({
      upstream: name,
      url: req.url!,
      ...(req.headers.cookie ? { cookie: req.headers.cookie } : {}),
      ...(req.headers.authorization
        ? { authorization: req.headers.authorization }
        : {}),
    });
  const server = createServer((req, res) => {
    // The front's check that the agent-server wants a credential.
    if (
      req.url === "/api/conversations/count" &&
      !req.headers.authorization &&
      !req.headers["x-session-api-key"]
    ) {
      res.writeHead(401);
      res.end();
      return;
    }
    record(req);
    if (req.url === "/server_info") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ version: "fixture" }));
      return;
    }
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end(name);
  });
  server.on("upgrade", (req, socket) => {
    record(req);
    socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
  });
  return server;
}

describe("front/server.mjs configuration", () => {
  it("refuses to start unless both the agent-server and pages are given", () => {
    const args = parseArgs([
      "--route",
      "/api=http://127.0.0.1:18000",
      "--default",
      "http://127.0.0.1:3001",
    ]);
    expect(() =>
      buildConfig(parseArgs(["--default", "http://127.0.0.1:3001"])),
    ).toThrow(/needs the agent-server/);
    expect(() =>
      buildConfig(parseArgs(["--route", "/api=http://127.0.0.1:18000"])),
    ).toThrow(/needs the pages/);
    expect(buildConfig(args)).toMatchObject({
      port: 8000,
      host: "127.0.0.1",
      routes: { "/api": "http://127.0.0.1:18000" },
      defaultBackend: "http://127.0.0.1:3001",
    });
  });

  it("forwards only to this machine", () => {
    const build = (...argv: string[]) => buildConfig(parseArgs(argv));
    expect(() =>
      build(
        "--route",
        "/api=http://agent.example:18000",
        "--default",
        "http://127.0.0.1:3001",
      ),
    ).toThrow(/forwards only to this machine: \/api=/);
    expect(() =>
      build(
        "--route",
        "/api=http://127.0.0.1:18000",
        "--default",
        "http://10.0.0.5:3001",
      ),
    ).toThrow(/forwards only to this machine: --default=/);
    expect(
      build(
        "--route",
        "/api=http://[::1]:18000",
        "--route",
        "/sockets=http://localhost:18000/",
        "--default",
        "http://127.0.0.1:3001",
      ).routes,
    ).toEqual({
      // Any spelling of the agent-server's port is the agent-server.
      "/api": "http://[::1]:18000",
      "/sockets": "http://[::1]:18000",
    });
    expect(() =>
      build(
        "--route",
        "/api=http://127.0.0.1:18000",
        "--default",
        "http://localhost:18000",
      ),
    ).toThrow(/pages need their own port/);
    expect(() =>
      build(
        "--route",
        "/api=http://127.0.0.1:18000/service",
        "--default",
        "http://127.0.0.1:3001",
      ),
    ).toThrow(/bare service origin/);
  });

  it("uses the checked connection for a forward and checks a new peer after restart", async () => {
    const ports: (number | undefined)[] = [];
    const server = createServer((req, res) => {
      ports.push(req.socket.remotePort);
      res.writeHead(req.url === "/api/conversations/count" ? 401 : 200);
      res.end();
    });
    const port = await listen(server);
    const origin = `http://${loopbackHost}:${port}`;
    const agent = await openGuardedAgent(origin);
    expect(agent).toBeTruthy();
    try {
      await new Promise<void>((resolve, reject) => {
        get(origin + "/health", { agent: agent! }, (res) => {
          res.resume();
          res.once("end", resolve);
        }).on("error", reject);
      });
      expect(ports).toHaveLength(2);
      expect(ports[0]).toBe(ports[1]);
      await close(server);
      const restarting = createServer((_req, res) => res.writeHead(503).end());
      await new Promise<void>((resolve) =>
        restarting.listen(port, loopbackHost, resolve),
      );
      try {
        expect(await openGuardedAgent(origin)).toBeNull();
        await expect(
          new Promise((resolve, reject) => {
            get(origin + "/health", { agent: agent! }, resolve).on(
              "error",
              reject,
            );
          }),
        ).rejects.toThrow();
      } finally {
        await close(restarting);
      }
    } finally {
      agent?.destroy();
      if (server.listening) await close(server);
    }
  });

  it("is what a launcher starts in the ingress's place", () => {
    expect(FRONT_SCRIPT).toMatch(/front[/\\]server\.mjs$/);
    expect(
      frontEnv(
        { stateDir: "/state", secretKey: "sk" },
        { OH_CANVAS_AUTH_SIGNING_KEY: "jwk" },
      ),
    ).toEqual({
      OH_CANVAS_AUTH_STATE_DIR: "/state",
      OH_SECRET_KEY: "sk",
      OH_CANVAS_AUTH_SIGNING_KEY: "jwk",
    });
  });
});

describe("what a launcher gives the agent-server and the person", () => {
  const env = () => ({
    OH_CANVAS_SECRET_STORE: "file",
    OH_SECRET_KEY: "launcher-test-secret",
    OH_CANVAS_AUTH_STATE_DIR: mkdtempSync(path.join(tmpdir(), "front-")),
  });
  const bind = { host: "127.0.0.1", port: 18990 };

  it("trusts the signing key the front will load, unless a trust is set", () => {
    const e = env();
    const trust = agentServerTrust(e, bind);
    expect(trust).toMatchObject({
      OH_AUTH_PUBLIC_KEYS_0_ISSUER: "http://127.0.0.1:18990",
      OH_AUTH_PUBLIC_KEYS_0_AUDIENCE: "agent-server",
    });
    expect(
      JSON.parse(trust.OH_AUTH_PUBLIC_KEYS_0_PUBLIC_KEY ?? "{}"),
    ).not.toHaveProperty("d");
    // The same store gives the same key, so the front and the trust agree.
    expect(agentServerTrust(e, bind)).toEqual(trust);
    expect(
      agentServerTrust({ ...e, OH_AUTH_PUBLIC_KEYS_0_KID: "set" }, bind),
    ).toEqual({});
  });

  it("prints a one-time link on loopback and none for a public origin", () => {
    const e = env();
    const link = localSignInLink(e, bind);
    expect(link).toMatch(
      /^http:\/\/127\.0\.0\.1:18990\/auth\/local\?link=[\w-]+$/,
    );
    expect(localSignInLink(e, bind)).not.toBe(link);
    expect(
      localSignInLink(
        {
          ...e,
          OH_CANVAS_PUBLIC_URL: "https://canvas.example",
          OH_CANVAS_GITHUB_CLIENT_ID: "id",
        },
        bind,
      ),
    ).toBeNull();
    // A LAN bind gets no link, even with a loopback public URL.
    expect(
      localSignInLink(
        { ...e, OH_CANVAS_PUBLIC_URL: "http://127.0.0.1:18990" },
        { host: "0.0.0.0", port: 18990 },
      ),
    ).toBeNull();
  });
});

describe("front/server.mjs with its upstreams", () => {
  const seen: Seen[] = [];
  const agentServer = recordingUpstream("agent-server", seen);
  const pages = recordingUpstream("pages", seen);
  const editor = recordingUpstream("editor", seen);
  let front: Server;
  let origin: string;
  let port: number;
  let stateDir: string;

  beforeAll(async () => {
    const agentServerPort = await listen(agentServer);
    const pagesPort = await listen(pages);
    const editorPort = await listen(editor);
    // A fixed port: sign-in on loopback uses it for the page's own origin.
    const probe = createServer();
    const frontPort = await listen(probe);
    await close(probe);
    const env: Record<string, string> = {
      OH_CANVAS_SECRET_STORE: "memory",
      OH_CANVAS_AUTH_STATE_DIR: (stateDir = guestOnStateDir()),
    };
    const config = buildConfig(
      parseArgs([
        "--port",
        String(frontPort),
        "--route",
        `/api=http://${loopbackHost}:${agentServerPort}`,
        "--route",
        `/sockets=http://${loopbackHost}:${agentServerPort}/`,
        "--route",
        `/server_info=http://${loopbackHost}:${agentServerPort}`,
        "--runtime-services-info",
        '{"fixture":true}',
        "--route",
        `/vscode=http://${loopbackHost}:${editorPort}`,
        "--default",
        `http://${loopbackHost}:${pagesPort}`,
      ]),
    );
    const auth = createCanvasAuth({
      env,
      config: resolveAuthConfig({ env, host: loopbackHost, port: frontPort })!,
      keyring: null,
    });
    front = await startFront(config, { env, auth });
    port = (front.address() as AddressInfo).port;
    origin = `http://${loopbackHost}:${port}`;
  });

  afterAll(async () => {
    await close(front);
    await Promise.all([close(agentServer), close(pages), close(editor)]);
  });

  async function guestSession(): Promise<string> {
    const response = await fetch(`${origin}/auth/guest`, {
      method: "POST",
      headers: { Origin: origin, "X-OH-Auth": "1" },
      redirect: "manual",
    });
    return response.headers.getSetCookie()[0].split(";")[0];
  }

  function upgrade(url: string, headers: string): Promise<string> {
    return new Promise((resolve) => {
      const sock = netConnect({ host: loopbackHost, port }, () => {
        sock.write(
          `GET ${url} HTTP/1.1\r\n` +
            `Host: ${loopbackHost}:${port}\r\n` +
            headers +
            "Upgrade: websocket\r\n" +
            "Connection: Upgrade\r\n" +
            "Sec-WebSocket-Version: 13\r\n" +
            "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n",
        );
      });
      sock.once("data", (data) => {
        sock.destroy();
        resolve(data.toString("latin1").split("\r\n")[0]);
      });
      sock.on("error", () => resolve(""));
    });
  }

  it("bounds idle listeners across repeated member requests", async () => {
    const client = new HttpAgent({ keepAlive: true, maxSockets: 1 });
    const counts: number[] = [];
    const measure = (req: IncomingMessage) => {
      if (req.url === "/vscode/fixture")
        counts.push(req.socket.listenerCount("timeout"));
    };
    front.on("request", measure);
    try {
      for (let i = 0; i < 16; i++) {
        await new Promise<void>((resolve, reject) => {
          get(origin + "/vscode/fixture", { agent: client }, (response) => {
            response.once("end", resolve);
            response.resume();
          }).on("error", reject);
        });
      }
      expect(counts).toHaveLength(16);
      expect(new Set(counts).size).toBe(1);
    } finally {
      front.off("request", measure);
      client.destroy();
    }
  });

  it("answers /auth itself and sends a page navigation without a session to sign-in", async () => {
    seen.length = 0;
    const config = await fetch(`${origin}/auth/config`);
    expect(await config.json()).toMatchObject({ guest: true });
    const page = await fetch(`${origin}/settings`, {
      headers: { Accept: "text/html" },
      redirect: "manual",
    });
    expect(page.status).toBe(302);
    expect(page.headers.get("location")).toBe(
      "/auth/sign-in?return_to=%2Fsettings",
    );
    expect(seen).toEqual([]);
  });

  it("gives a member's token to the agent-server only, and the session cookie to no upstream", async () => {
    const session = await guestSession();
    const cookie = `${session}; theme=dark`;
    seen.length = 0;

    // The front is under test here, not an agent-server API call.
    // eslint-disable-next-line local/no-direct-agent-server-fetch
    await fetch(`${origin}/api/conversations`, { headers: { Cookie: cookie } });
    await fetch(`${origin}/assets/app.js`, { headers: { Cookie: cookie } });
    await fetch(`${origin}/vscode/`, { headers: { Cookie: cookie } });
    const socketHeaders = `Cookie: ${cookie}\r\nOrigin: ${origin}\r\n`;
    await upgrade("/sockets/events", socketHeaders);
    await upgrade("/vscode/socket", socketHeaders);

    expect(seen).toEqual([
      {
        upstream: "agent-server",
        url: "/api/conversations",
        cookie: "theme=dark",
        authorization: expect.stringMatching(/^Bearer /),
      },
      { upstream: "pages", url: "/assets/app.js", cookie: "theme=dark" },
      { upstream: "editor", url: "/vscode/", cookie: "theme=dark" },
      {
        upstream: "agent-server",
        url: "/sockets/events",
        cookie: "theme=dark",
        authorization: expect.stringMatching(/^Bearer /),
      },
      { upstream: "editor", url: "/vscode/socket", cookie: "theme=dark" },
    ]);
  });

  it("augments server info over the member's guarded connection", async () => {
    const cookie = await guestSession();
    const response = await fetch(origin + "/server_info", {
      headers: { Cookie: cookie },
    });
    expect(await response.json()).toMatchObject({
      version: "fixture",
      runtime_services: { fixture: true },
    });
  });

  it("refuses a member's socket from another origin, and every automation socket", async () => {
    const session = await guestSession();
    seen.length = 0;

    const foreign = await upgrade(
      "/sockets/events",
      `Cookie: ${session}\r\nOrigin: https://evil.example\r\n`,
    );
    const automation = await upgrade(
      "/api/automation/v1/events",
      `Cookie: ${session}\r\nOrigin: ${origin}\r\n`,
    );

    expect(foreign).toBe("HTTP/1.1 403 Forbidden");
    expect(automation).toBe("HTTP/1.1 403 Forbidden");
    expect(seen).toEqual([]);
  });

  it("answers automation itself: it does not run with member sign-in", async () => {
    const session = await guestSession();
    seen.length = 0;
    // eslint-disable-next-line local/no-direct-agent-server-fetch
    const response = await fetch(`${origin}/api/automation/v1/automations`, {
      headers: { Cookie: session },
    });
    expect(response.status).toBe(404);
    expect(seen).toEqual([]);
  });

  it("keeps an unready agent-server closed", async () => {
    const env: Record<string, string> = {
      OH_CANVAS_SECRET_STORE: "memory",
      OH_CANVAS_AUTH_STATE_DIR: mkdtempSync(path.join(tmpdir(), "front-")),
    };
    const probe = createServer();
    const openPort = await listen(probe);
    await close(probe);
    const requests: string[] = [];
    const unready = createServer((req, res) => {
      requests.push(req.url!);
      res.writeHead(503).end();
    });
    const unreadyPort = await listen(unready);
    const open = await startFront(
      buildConfig(
        parseArgs([
          "--port",
          String(openPort),
          "--route",
          `/api=http://${loopbackHost}:${unreadyPort}`,
          "--default",
          `http://${loopbackHost}:${(pages.address() as AddressInfo).port}`,
        ]),
      ),
      { env },
    );
    seen.length = 0;
    // eslint-disable-next-line local/no-direct-agent-server-fetch
    const response = await fetch(
      `http://${loopbackHost}:${openPort}/api/conversations`,
    );
    expect(response.status).toBe(503);
    expect(requests).toEqual(["/api/conversations/count"]);
    expect(seen).toEqual([]);
    await close(open);
    await close(unready);
  });

  it("forwards an agent key as a token and refuses a credential it does not know", async () => {
    const store = openMemberStore({ dir: stateDir });
    const { secret } = store.createAgent({ name: "Grumpy", role: "read" });
    store.close();
    seen.length = 0;
    // eslint-disable-next-line local/no-direct-agent-server-fetch
    const agent = await fetch(`${origin}/api/conversations`, {
      headers: { Authorization: `Bearer ${secret}` },
    });
    // eslint-disable-next-line local/no-direct-agent-server-fetch
    const shared = await fetch(`${origin}/api/conversations`, {
      headers: { "X-Session-API-Key": "old-shared-key" },
    });
    expect([agent.status, shared.status]).toEqual([200, 401]);
    expect(seen).toEqual([
      {
        upstream: "agent-server",
        url: "/api/conversations",
        authorization: expect.stringMatching(/^Bearer /),
      },
    ]);
  });
});

describe("the exit filter on what goes back to readers", () => {
  const leaky = { llm: { api_key: "sk-live-0123456789abcdef" } };
  const clean = { llm: { api_key: "**********" } };
  const page = {
    total: 12,
    next_page_id: "next-fixture",
    summary: { label: "reading list", complete: false },
    items: Array.from({ length: 12 }, (_, i) => ({
      title: "chapter " + i,
      text: "a".repeat(10000),
    })),
    tags: ["fiction", "reference"],
  };
  const slowPage = {
    ...page,
    items: page.items.map(({ title }) => ({
      title,
      text: "slow-fixture ".repeat(760),
    })),
  };
  let asked: unknown[] = [];
  let modelDown = false;
  let malformed = false;
  let modelDelayMs = 0;
  // A stand-in for the decision model: a value with "sk-live" is a secret.
  const ask = async (state: unknown, signal?: AbortSignal) => {
    asked.push(state);
    if (JSON.stringify(state).includes("slow-fixture")) {
      return new Promise<number>((_, reject) => {
        signal?.addEventListener("abort", () => reject(signal.reason), {
          once: true,
        });
      });
    }
    await new Promise((resolve) => setTimeout(resolve, modelDelayMs));
    if (modelDown) throw new Error("529");
    if (malformed) return NaN;
    return JSON.stringify(state).includes("sk-live") ? 0.97 : 0.02;
  };
  const details: Record<string, unknown>[] = [];
  const audit: string[] = [];
  const agentServer = createServer((req, res) => {
    if (req.url === "/api/conversations/count" && !req.headers.authorization) {
      res.writeHead(401).end();
      return;
    }
    if (req.url === "/api/page" || req.url === "/api/slow-page") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(req.url === "/api/page" ? page : slowPage));
      return;
    }
    if (req.url === "/api/large") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("x".repeat(2_000_001));
      return;
    }
    if (req.url?.startsWith("/api/partial")) {
      res.writeHead(206, {
        "Content-Type": "application/json",
        "X-Fixture": "unchanged",
      });
      res.end(' { "items": [ "fixture note" ] } ');
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(req.url === "/api/settings" ? leaky : clean));
  });
  const events = new WebSocketServer({ server: agentServer });
  events.on("connection", (ws, req) => {
    if (req.url === "/sockets/slow-page") {
      ws.send(
        JSON.stringify({ text: "one", notes: "slow-fixture ".repeat(15000) }),
      );
      ws.send(JSON.stringify({ text: "two" }));
      ws.close(1000);
      return;
    }
    if (req.url === "/sockets/finished") {
      // A run that ends: its last events, then a normal close.
      ws.send(JSON.stringify({ kind: "MessageEvent", text: "one" }));
      ws.send(JSON.stringify({ kind: "MessageEvent", text: "two" }));
      ws.close(1000);
      return;
    }
    ws.once("message", () => {
      ws.send(JSON.stringify({ kind: "StreamingDeltaEvent", delta: "sk-" }));
      ws.send(JSON.stringify({ kind: "MessageEvent", text: "Plan ready" }));
      setTimeout(
        () =>
          ws.send(
            JSON.stringify({
              kind: "ObservationEvent",
              output: "KEY=sk-live-0123456789abcdef",
            }),
          ),
        50,
      );
    });
  });
  let front: Server;
  let origin: string;
  let readKey: string;
  let writeKey: string;

  beforeAll(async () => {
    const agentServerPort = await listen(agentServer);
    const pages = recordingUpstream("pages", []);
    const pagesPort = await listen(pages);
    const stateDir = guestOnStateDir();
    const store = openMemberStore({ dir: stateDir });
    readKey = store.createAgent({ name: "Reader", role: "read" }).secret;
    writeKey = store.createAgent({ name: "Writer", role: "write" }).secret;
    store.close();
    // A fixed port: on loopback the page's own origin uses it.
    const probe = createServer();
    const frontPort = await listen(probe);
    await close(probe);
    front = await startFront(
      buildConfig(
        parseArgs([
          "--port",
          String(frontPort),
          "--route",
          `/api=http://${loopbackHost}:${agentServerPort}`,
          "--route",
          `/sockets=http://${loopbackHost}:${agentServerPort}`,
          "--default",
          `http://${loopbackHost}:${pagesPort}`,
        ]),
      ),
      {
        env: {
          OH_CANVAS_SECRET_STORE: "memory",
          OH_CANVAS_AUTH_STATE_DIR: stateDir,
        },
        exitFilter: createExitFilter({
          ask,
          record: (action: string, entry: Record<string, unknown>) => {
            audit.push(action);
            details.push(entry);
          },
        }),
      },
    );
    origin = `http://${loopbackHost}:${(front.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await close(front);
    events.close();
    await close(agentServer);
  });

  const get = (url: string, key: string) =>
    fetch(origin + url, { headers: { Authorization: `Bearer ${key}` } });

  it("holds back an answer with a secret from a reader and lets a clean one through", async () => {
    asked = [];
    const held = await get("/api/settings", readKey);
    const passed = await get("/api/clean", readKey);
    expect(held.status).toBe(503);
    expect(await held.json()).toMatchObject({ error: { code: "held_back" } });
    expect([passed.status, await passed.json()]).toEqual([200, clean]);
    expect(asked).toEqual([leaky, clean]);
  });

  it("delivers a permitted multi-piece page when its single check expires", async () => {
    asked = [];
    const response = await get("/api/slow-page", readKey);
    expect(response.status).toBe(200);
    expect((await response.text()) === JSON.stringify(slowPage)).toBe(true);
    expect(asked).toHaveLength(8);
    expect(details.at(-1)).toMatchObject({
      transport: "http",
      outcome: "unavailable",
      error: "timeout",
    });
    expect(details.at(-1)).not.toHaveProperty("verdict");
    expect(JSON.stringify(details.at(-1))).not.toContain("slow-fixture");
  }, 8000);
  it("checks every field of a large reader page and returns the original document", async () => {
    asked = [];
    const response = await get("/api/page", readKey);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(JSON.stringify(page));
    const { items, ...metadata } = page;
    expect(asked).toContainEqual(metadata);
    const batches = asked.filter(
      (piece): piece is { items: unknown[] } =>
        typeof piece === "object" &&
        piece !== null &&
        "items" in piece &&
        Array.isArray(piece.items),
    );
    expect(batches.flatMap((piece) => piece.items)).toEqual(items);
    expect(
      asked.every((piece) => Buffer.byteLength(JSON.stringify(piece)) <= 16384),
    ).toBe(true);
  });

  it("lets Guest's ordinary reads through, checked", async () => {
    const session = await fetch(`${origin}/auth/guest`, {
      method: "POST",
      headers: { Origin: origin, "X-OH-Auth": "1" },
      redirect: "manual",
    });
    const cookie = session.headers.getSetCookie()[0].split(";")[0];
    asked = [];
    // eslint-disable-next-line local/no-direct-agent-server-fetch
    const response = await fetch(`${origin}/api/conversations`, {
      headers: { Cookie: cookie },
    });
    expect([response.status, await response.json()]).toEqual([200, clean]);
    expect(asked).toEqual([clean]);
  });

  it("returns Guest's masked answer during an outage and logs no network identity", async () => {
    const session = await fetch(origin + "/auth/guest", {
      method: "POST",
      headers: { Origin: origin, "X-OH-Auth": "1" },
      redirect: "manual",
    });
    const cookie = session.headers.getSetCookie()[0].split(";")[0];
    modelDown = true;
    try {
      const response = await fetch(origin + "/api/clean", {
        headers: { Cookie: cookie },
      });
      expect([response.status, await response.json()]).toEqual([200, clean]);
      const entry = details.at(-1);
      expect(entry).toMatchObject({
        scope: "guest",
        outcome: "unavailable",
        fields: ["llm"],
      });
      expect(entry).not.toHaveProperty("memberId");
      expect(JSON.stringify(entry)).not.toContain("127.0.0.1");
    } finally {
      modelDown = false;
    }
  });

  it("keeps the deterministic size limit during a model outage", async () => {
    modelDown = true;
    asked = [];
    try {
      const response = await get("/api/large", readKey);
      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({
        error: { code: "held_back" },
      });
      expect(asked).toHaveLength(0);
      expect(details.at(-1)).toMatchObject({
        outcome: "held",
        error: "oversize",
      });
    } finally {
      modelDown = false;
    }
  });

  it("sends a reader the last events before the agent-server's normal close", async () => {
    modelDelayMs = 100;
    const ws = new WebSocket(
      `${origin.replace("http", "ws")}/sockets/finished`,
      { headers: { Authorization: `Bearer ${readKey}`, Origin: origin } },
    );
    const got: string[] = [];
    ws.on("message", (data) => got.push(JSON.parse(String(data)).text));
    const code = await new Promise<number>((resolve) =>
      ws.on("close", (c) => resolve(c)),
    );
    modelDelayMs = 0;
    expect(got).toEqual(["one", "two"]);
    expect(code).toBe(1000);
  });

  it("never asks the model about a writer's answers", async () => {
    asked = [];
    const response = await get("/api/settings", writeKey);
    expect([response.status, await response.json()]).toEqual([200, leaky]);
    expect(asked).toEqual([]);
  });

  it("preserves the permitted upstream status, headers and exact bytes on outage", async () => {
    modelDown = true;
    audit.length = 0;
    try {
      const response = await get(
        "/api/partial/private-label?foo=private-query",
        readKey,
      );
      expect(response.status).toBe(206);
      expect(response.headers.get("x-fixture")).toBe("unchanged");
      expect(await response.text()).toBe(' { "items": [ "fixture note" ] } ');
      expect(audit).toEqual(["exit_filter.unavailable"]);
      expect(details.at(-1)).toMatchObject({
        outcome: "unavailable",
        transport: "http",
        scope: "agent",
        memberId: expect.any(String),
        requestId: expect.any(String),
        latencyMs: expect.any(Number),
        fields: ["items"],
      });
      expect(JSON.stringify(details)).not.toMatch(
        /private-label|private-query|fixture note|sk-live|529/,
      );
    } finally {
      modelDown = false;
    }
  });

  it("passes the original projected answer when no score can be read", async () => {
    malformed = true;
    try {
      const response = await get("/api/clean", readKey);
      expect([response.status, await response.json()]).toEqual([200, clean]);
      expect(details.at(-1)).toMatchObject({
        outcome: "unavailable",
        error: "malformed",
      });
    } finally {
      malformed = false;
    }
  });

  it("delivers queued final events in order through an outage and ordinary close", async () => {
    modelDown = true;
    modelDelayMs = 40;
    const start = details.length;
    try {
      const ws = new WebSocket(
        origin.replace("http", "ws") + "/sockets/finished",
        { headers: { Authorization: "Bearer " + readKey, Origin: origin } },
      );
      const got: string[] = [];
      ws.on("message", (data) => got.push(JSON.parse(String(data)).text));
      const code = await new Promise<number>((resolve) =>
        ws.on("close", resolve),
      );
      expect([code, got]).toEqual([1000, ["one", "two"]]);
      const logged = details.slice(start);
      expect(logged.length).toBeGreaterThan(0);
      expect(
        logged.every(
          (row) =>
            row.outcome === "unavailable" &&
            row.transport === "socket" &&
            row.requestId === logged[0].requestId,
        ),
      ).toBe(true);
    } finally {
      modelDown = false;
      modelDelayMs = 0;
    }
  });

  it("drains the last frames in order after a multi-piece decision expires", async () => {
    const start = details.length;
    const ws = new WebSocket(
      origin.replace("http", "ws") + "/sockets/slow-page",
      { headers: { Authorization: "Bearer " + readKey, Origin: origin } },
    );
    const got: string[] = [];
    ws.on("message", (data) => got.push(JSON.parse(String(data)).text));
    const code = await new Promise<number>((resolve) =>
      ws.on("close", resolve),
    );
    expect([code, got]).toEqual([1000, ["one", "two"]]);
    expect(details.slice(start)).toContainEqual(
      expect.objectContaining({
        transport: "socket",
        outcome: "unavailable",
        error: "timeout",
      }),
    );
  }, 8000);

  it("checks a reader's socket events, drops token streaming, and closes at a secret", async () => {
    audit.length = 0;
    const ws = new WebSocket(
      `${origin.replace("http", "ws")}/sockets/events/abc`,
      {
        headers: { Authorization: `Bearer ${readKey}`, Origin: origin },
      },
    );
    const got: string[] = [];
    ws.on("open", () => ws.send(JSON.stringify({ hello: true })));
    ws.on("message", (data) => got.push(JSON.parse(String(data)).kind));
    const [code] = await new Promise<[number]>((resolve) =>
      ws.on("close", (c) => resolve([c])),
    );
    expect(got).toEqual(["MessageEvent"]);
    expect(code).toBe(1008);
    expect(audit.filter((action) => action !== "exit_filter.allow")).toEqual([
      "exit_filter.held",
    ]);
    expect(details.at(-1)).toMatchObject({
      outcome: "held",
      verdict: "secret",
      score: 0.97,
    });
    expect(JSON.stringify(details)).not.toContain("sk-live");
  });
});

describe("bounded reader decision diagnostics", () => {
  it.each([
    [
      "timeout",
      async () => {
        throw new DOMException("private-error", "TimeoutError");
      },
    ],
    [
      "malformed",
      async () => Response.json({ answers: { leak: { noul: 1.5 } } }),
    ],
    ["malformed", async () => new Response("private-body")],
    [
      "malformed",
      async () =>
        Response.json({
          answers: { leak: { noul: 0.9 } },
          padding: "x".repeat(17000),
        }),
    ],
    ["backpressure", async () => new Response("private-body", { status: 429 })],
  ] as const)(
    "treats %s as unavailable without provider data",
    async (error, fetchImpl) => {
      const entries: object[] = [];
      const ask = decisionModel({
        url: "http://localhost/mock",
        token: "private-token",
        fetchImpl,
      });
      const filter = createExitFilter({
        ask,
        record: (_action: string, entry: object) => entries.push(entry),
      });
      expect(
        await filter.check({ items: ["private-text"] }, "private-path"),
      ).toBe("unavailable");
      expect(entries[0]).toMatchObject({
        outcome: "unavailable",
        error,
        fields: ["items"],
      });
      expect(JSON.stringify(entries)).not.toContain("private");
    },
  );
  it.each(["allow", "held", "unavailable"] as const)(
    "accounts for the page metadata verdict on %s",
    async (outcome) => {
      const entries: object[] = [];
      const filter = createExitFilter({
        ask: async (state) => {
          if (
            typeof state === "object" &&
            state !== null &&
            "summary" in state
          ) {
            if (outcome === "unavailable") throw new Error("mock outage");
            if (outcome === "held") return 0.8;
          }
          return 0.01;
        },
        record: (_action: string, entry: object) => entries.push(entry),
      });
      const page = {
        items: [{ text: "a".repeat(60000) }, { text: "b".repeat(30000) }],
        summary: "fixture metadata",
      };
      expect(await filter.check(page, "http")).toBe(outcome);
      expect(entries[0]).toMatchObject({ outcome });
      if (outcome === "unavailable")
        expect(entries[0]).not.toHaveProperty("verdict");
      expect(JSON.stringify(entries)).not.toContain("fixture metadata");
    },
  );
  it("covers a long summary on an empty page in bounded overlapping pieces", async () => {
    const parts: string[] = [];
    const filter = createExitFilter({
      ask: async (state) => {
        parts.push(String(state));
        return 0.01;
      },
      record: () => {},
    });
    const summary =
      "first paragraph " + "context ".repeat(12000) + "final paragraph";
    expect(await filter.check({ items: [], summary }, "http")).toBe("allow");
    expect(parts.length).toBeGreaterThan(1);
    expect(
      parts.every((piece) => Buffer.byteLength(JSON.stringify(piece)) <= 16384),
    ).toBe(true);
    expect(parts[0].includes('"items":[]')).toBe(true);
    expect(parts[0].includes("first paragraph")).toBe(true);
    expect(parts.at(-1)?.includes("final paragraph")).toBe(true);
  });

  it("holds a positive chunk even if another chunk has no verdict", async () => {
    const entries: object[] = [];
    const filter = createExitFilter({
      ask: async (state) => {
        if (String(state).startsWith("A")) throw new Error("private");
        return 0.75;
      },
      record: (_action: string, entry: object) => entries.push(entry),
    });
    expect(
      await filter.check("A".repeat(2000) + "B".repeat(80000), "http"),
    ).toBe("held");
    expect(entries[0]).toMatchObject({
      outcome: "held",
      score: 0.75,
      verdict: "secret",
    });
  });
  it.each([false, true])(
    "shares a single deadline across waves and preserves a completed hold (%s)",
    async (positive) => {
      vi.useFakeTimers();
      try {
        const entries: object[] = [];
        const signals: AbortSignal[] = [];
        const ask = decisionModel({
          url: "http://localhost/mock",
          token: "fixture",
          fetchImpl: async (_url, init) => {
            const signal = init!.signal!;
            signals.push(signal);
            const call = signals.length;
            await new Promise<void>((resolve, reject) => {
              const onAbort = () => {
                clearTimeout(timer);
                reject(signal.reason);
              };
              const timer = setTimeout(() => {
                signal.removeEventListener("abort", onAbort);
                resolve();
              }, 2000);
              signal.addEventListener("abort", onAbort, { once: true });
            });
            return Response.json({
              answers: { leak: { noul: positive && call === 1 ? 0.9 : 0.1 } },
            });
          },
        });
        const filter = createExitFilter({
          ask,
          record: (_action: string, entry: object) => entries.push(entry),
        });
        const result = filter.check(
          {
            items: Array.from({ length: 30 }, () => ({
              text: "a".repeat(10000),
            })),
          },
          "http",
        );
        await vi.advanceTimersByTimeAsync(3000);
        expect(entries[0]).toMatchObject({
          outcome: positive ? "held" : "unavailable",
          error: "timeout",
        });
        expect(await result).toBe(positive ? "held" : "unavailable");
        expect(signals.length).toBeGreaterThan(8);
        expect(new Set(signals).size).toBe(1);
        expect(signals[0].aborted).toBe(true);
        const admitted = signals.length;
        await vi.advanceTimersByTimeAsync(5000);
        expect(signals.length).toBe(admitted);
        const next = filter.check("ordinary", "http");
        await vi.advanceTimersByTimeAsync(2000);
        expect(await next).toBe("allow");
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    },
  );
  it("bounds serialized multilingual state including escaping", async () => {
    const sizes: number[] = [];
    const filter = createExitFilter({
      ask: async (piece) => {
        sizes.push(Buffer.byteLength(JSON.stringify(piece)));
        return 0.01;
      },
      record: () => {},
    });
    expect(
      await filter.check({ items: [{ text: '春🌱"'.repeat(9000) }] }, "http"),
    ).toBe("allow");
    expect(sizes.length).toBeGreaterThan(1);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(16384);
  });
  it("does not retain more work when all eight model calls are occupied", async () => {
    let finish!: (score: number) => void;
    const pending = new Promise<number>((resolve) => {
      finish = resolve;
    });
    let calls = 0;
    const entries: object[] = [];
    const filter = createExitFilter({
      ask: async () => {
        calls++;
        return pending;
      },
      record: (_action: string, entry: object) => entries.push(entry),
    });
    const busy = Array.from({ length: 8 }, () => filter.check("item", "http"));
    const extra = filter.check("other", "http");
    finish(0.01);
    expect(await extra).toBe("unavailable");
    await Promise.all(busy);
    expect(calls).toBe(8);
    expect(entries[0]).toMatchObject({ error: "backpressure" });
  });
  it("samples passes and limits repeated failures and flags independently", async () => {
    const entries: Record<string, unknown>[] = [];
    const filter = createExitFilter({
      ask: async (state) => Number(state),
      record: (_action: string, entry: Record<string, unknown>) =>
        entries.push(entry),
    });
    for (const score of [0.01, 0.99, NaN])
      for (let i = 0; i < 300; i++) await filter.check(score, "http");
    for (const outcome of ["allow", "held", "unavailable"]) {
      const logged = entries.filter((e) => e.outcome === outcome);
      expect(logged.length).toBeGreaterThan(0);
      expect(logged.length).toBeLessThanOrEqual(10);
    }
    expect(JSON.stringify(entries).length).toBeLessThan(10000);
  });
});
