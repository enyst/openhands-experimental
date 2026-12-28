import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer, request } from "node:https";
import { once } from "node:events";
import { mkdtempSync, rmSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { createSecretServiceStore } from "../../scripts/mars-secret-store.mjs";
import { manage, listen } from "../../front/egress.mjs";

// Exercise the Secret Service adapter with an in-memory secret-tool double.
// No platform auto-detection or native session, even on a developer Mac.
import { syntheticPull } from "../../deploy/egress/verify/pull.mjs";

import { memberHosts } from "../../front/member-github.mjs";

export async function fixture(t, repository, routes) {
  const entries = new Map();
  const keyring = createSecretServiceStore({
    run(_exe, [op, ...args], options) {
      const account = args.at(-1);
      if (op === "store") entries.set(account, options.input);
      if (op === "clear") entries.delete(account);
      return entries.get(account) ?? "";
    },
  });
  const directory = realpathSync(mkdtempSync("/tmp/oh-egress-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const socket = join(directory, "gate.sock");
  const pem = execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-subj",
      "/CN=localhost",
      "-keyout",
      "-",
      "-out",
      "-",
      "-days",
      "1",
    ],
    { stdio: ["ignore", "pipe", "ignore"] },
  ).toString();
  const cert = pem.slice(pem.indexOf("-----BEGIN CERTIFICATE"));
  const expected = new Map(),
    values = [];
  const seen = [],
    audit = [];
  let mode = "ok";
  const upstream = createServer({ key: pem, cert }, async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const value = expected.get(req.headers.host);
    if (mode === "slow") now += 60_000;
    seen.push([
      req.headers.host,
      req.url,
      req.headers.authorization === "Bearer " + value,
      values.some((v) => body.includes(v)),
    ]);
    res.setHeader("x-private", value);
    if (mode === "redirect") res.writeHead(302, { location: "/other" });
    if (mode === "ok" && req.headers.host.endsWith(".example.test"))
      return res.end(JSON.stringify({ status: "synthetic" }));
    if (mode === "ok" && req.url.startsWith("/repos/"))
      return res.end(JSON.stringify(syntheticPull(req.url)));
    res.end(
      JSON.stringify(
        mode === "echo"
          ? { login: value }
          : req.url === "/user"
            ? { login: "fixture" }
            : {
                id: "chatcmpl-fixture",
                object: "chat.completion",
                created: 1,
                model: "gpt-4o-mini",
                choices: [
                  {
                    index: 0,
                    message: { role: "assistant", content: "fixture answer" },
                    finish_reason: "stop",
                  },
                ],
                usage: {
                  prompt_tokens: 2,
                  completion_tokens: 2,
                  total_tokens: 4,
                },
              },
      ),
    );
  });
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  t.after(() => upstream.close());
  let now = 0;
  const start = () =>
    listen(socket, keyring, {
      repository,
      routes,
      clock: () => now,
      audit: (event) => audit.push(event),
      send: (options, callback) =>
        request(
          {
            ...options,
            headers: { ...options.headers, host: options.hostname },
            hostname: "127.0.0.1",
            servername: "localhost",
            port: upstream.address().port,
            ca: cert,
          },
          callback,
        ),
    });
  let gate = await start();
  const close = () => new Promise((resolve) => gate.close(resolve));
  t.after(close);
  const register = (name = "GITHUB_TOKEN", scope) => {
    const value = randomBytes(30).toString("hex");
    const ref = manage(keyring, "set", name, value, scope);
    values.push(value);
    expected.set(
      name === "GITHUB_TOKEN" ? "api.github.com" : "api.openai.com",
      value,
    );
    return ref;
  };
  return {
    socket,
    audit,
    seen,
    register,
    host: (method, input) => memberHosts(keyring, routes, method, input),
    registerHost(grant) {
      const token = "fixture-" + randomBytes(30).toString("hex");
      const result = memberHosts(keyring, routes, "POST", {
        version: null,
        ...grant,
        token,
      });
      if (result.status !== 200) throw Error("Registration failed");
      values.push(token);
      expected.set(grant.host, token);
      return result.body.reference;
    },
    remove: () => manage(keyring, "delete", "GITHUB_TOKEN"),
    advance: (minutes) => {
      now += minutes * 60_000;
    },
    restart: async (nextRoutes = routes) => {
      routes = nextRoutes;
      await close();
      gate = await start();
    },
    mode: (next) => {
      mode = next;
    },
    clean: (output) =>
      values.every((value) => !JSON.stringify(output).includes(value)),
  };
}
