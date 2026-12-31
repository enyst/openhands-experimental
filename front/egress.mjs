#!/usr/bin/env node
// Run as the trusted front user, independently of the public listener.
import { chmodSync, lstatSync, realpathSync } from "node:fs";
import { createServer } from "node:http";
import { request } from "node:https";
import { dirname, isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";
import { once } from "node:events";
import { openOsKeychain } from "../scripts/mars-secret-store.mjs";
import { manage, registry } from "./egress-policy.mjs";

import { githubRead } from "./github-reads.mjs";

import { hostGrants } from "./host-grants.mjs";

export { manage };
const messages = {
  401: "Unknown or expired credential. Resolve the protected reference again.",
  403: "Unsupported request. Use a matching gate route and credential.",
  502: "The destination did not return a supported response.",
  503: "Protected credential unavailable. Check the trusted gate and native store.",
};

async function read(stream, limit) {
  const chunks = [];
  for await (const chunk of stream) {
    limit -= chunk.length;
    if (limit < 0) throw Error("Size limit");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function upstream(send, entry, body, signal) {
  const { policy, value } = entry;
  return new Promise((resolve, reject) => {
    const req = send(
      {
        hostname: policy.host,
        path: policy.path,
        method: policy.method,
        agent: false,
        rejectUnauthorized: true,
        signal,
        headers: {
          "user-agent": "openhands-egress",
          accept: "application/json",
          authorization: "Bearer " + value,
          ...(body
            ? {
                "content-type": "application/json",
                "content-length": Buffer.byteLength(body),
              }
            : {}),
        },
      },
      async (res) => {
        try {
          if (res.statusCode !== 200) {
            res.destroy();
            reject();
            return;
          }
          // Re-serialize JSON to catch escaped copies too. Only use trusted
          // endpoints that do not disclose or transform credentials in responses.
          const result = JSON.stringify(
            JSON.parse(await read(res, 4 * 1024 * 1024)),
          );
          if (result.includes(value)) reject();
          else
            resolve(
              policy.project
                ? JSON.stringify(policy.project(JSON.parse(result)))
                : result,
            );
        } catch {
          reject();
        }
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

export async function listen(
  socket,
  store,
  {
    clock = () => performance.now(),
    send = request,
    repository,
    routes,
    audit = (event) => console.log(JSON.stringify(event)),
    proxy,
  } = {},
) {
  const dir = dirname(socket);
  const stat = lstatSync(dir);
  if (
    !store ||
    !isAbsolute(socket) ||
    realpathSync(dir) !== dir ||
    !stat.isDirectory() ||
    stat.uid !== process.getuid() ||
    stat.mode & 0o027
  )
    throw Error("Use a trusted private socket directory");
  const leases = registry(store, clock, repository, hostGrants(routes));
  const server = createServer(
    { requestTimeout: 15000, headersTimeout: 10000 },
    async (req, res) => {
      let name;
      const mint = req.url === "/mint";
      function finish(status, data) {
        audit({
          time: new Date().toISOString(),
          action: mint ? "mint" : "use",
          name,
          status,
        });
        res.writeHead(status, {
          "X-OpenHands-Gate": "1",
          "Cache-Control": "no-store",
          "Content-Type":
            status === 200 && !mint ? "application/json" : "text/plain",
        });
        res.end(data ?? messages[status]);
      }
      try {
        const auth = req.headersDistinct.authorization;
        if (auth?.length !== 1) return finish(401);
        const bearer = auth[0].startsWith("Bearer ");
        // gh api uses the GitHub token scheme on some releases.
        if (!bearer && (mint || !auth[0].startsWith("token ")))
          return finish(401);
        const token = auth[0].slice(bearer ? 7 : 6);
        let body = await read(req, 1024 * 1024);
        if (mint) {
          if (req.method !== "POST" || body) return finish(403);
          const lease = leases.mint(token);
          return lease ? finish(200, lease) : finish(401);
        }
        const entry = leases.resolve(token);
        if (!entry) return finish(401);
        name = entry.name;
        if (entry.repository) {
          if (
            req.headersDistinct.host?.length !== 1 ||
            req.headers.host !== "api.github.com"
          )
            return finish(403);
          entry.policy = githubRead(entry.repository, req.url);
          if (!entry.policy) return finish(403);
        } else if (!bearer) return finish(401);
        const { policy } = entry;
        if (
          policy.matchHost &&
          (req.headersDistinct.host?.length !== 1 ||
            req.headers.host !== policy.host)
        )
          return finish(403);
        if (req.method !== policy.method || req.url !== policy.route)
          return finish(403);
        if (policy.method === "POST") {
          let chat;
          try {
            chat = JSON.parse(body);
          } catch {
            return finish(403);
          }
          if (
            chat?.model !== "gpt-4o-mini" ||
            !Array.isArray(chat.messages) ||
            chat.stream
          )
            return finish(403);
          body = JSON.stringify(chat);
        } else if (body) return finish(403);
        const controller = new AbortController();
        res.once("close", () => controller.abort());
        try {
          const data = await upstream(
            send,
            entry,
            body,
            AbortSignal.any([controller.signal, AbortSignal.timeout(90000)]),
          );
          entry.renew();
          finish(200, data);
        } catch {
          finish(502);
        }
      } catch {
        finish(503);
      }
    },
  );
  server.maxConnections = proxy ? 256 : 64;
  if (proxy) {
    // Only here, so a gate without --proxy needs no installed package.
    const { startProxy } = await import("./proxy.mjs");
    const { child, relay } = await startProxy(dir, store, leases, {
      ...proxy,
      audit,
    });
    server.on("connect", relay);
    server.proxy = child;
    // Without its proxy the gate stops too, and its supervisor restarts both.
    child.once("exit", () => {
      if (!server.listening) return;
      process.exitCode = 1;
      server.close();
      server.closeAllConnections();
    });
  }
  server.on("upgrade", (_req, client) => client.destroy());
  try {
    server.listen(socket);
    await once(server, "listening");
    chmodSync(socket, 0o660);
  } catch (error) {
    server.close();
    server.proxy?.kill();
    throw error;
  }
  return server;
}

async function main([action, target, flag, ...extra]) {
  if (extra.length || !target || !["set", "delete", "serve"].includes(action))
    throw Error();
  if (flag && (action !== "serve" || flag !== "--proxy")) throw Error();
  const store = openOsKeychain();
  if (action === "serve") {
    process.umask(0o077);
    const server = await listen(target, store, {
      repository: process.env.OH_EGRESS_GITHUB_REPOSITORY,
      routes: process.env.OH_EGRESS_TOKEN_ROUTES,
      proxy: flag && {},
    });
    for (const sig of ["SIGINT", "SIGTERM"])
      process.once(sig, () => {
        server.close();
        server.proxy?.kill();
      });
    return;
  }
  if (action === "set" && process.stdin.isTTY) throw Error();
  const value =
    action === "set" ? (await read(process.stdin, 514)).trimEnd() : undefined;
  const repository =
    target === "GITHUB_TOKEN" && action === "set"
      ? process.env.OH_EGRESS_GITHUB_REPOSITORY
      : undefined;
  console.log(manage(store, action, target, value, repository));
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main(process.argv.slice(2)).catch(() => {
    console.error(
      "Gate unavailable. Use serve /absolute/path.sock [--proxy] or set|delete GITHUB_TOKEN|OPENAI_API_KEY with an unlocked native store. Pipe the token on stdin for set.",
    );
    process.exitCode = 1;
  });
}
