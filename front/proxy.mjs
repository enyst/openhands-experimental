// The agent's way out. Anthropic's sandbox-runtime proxy (srt-proxy) runs as a
// child with no key of its own and asks this side about every request; this
// side says whether it may go and which registered credential goes with it.
import { spawn } from "node:child_process";
import { chmodSync, rmSync, writeFileSync } from "node:fs";
import { once } from "node:events";
import { connect, createServer } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { generateCa } from "@anthropic-ai/sandbox-runtime";

const GITHUB = ["github.com", "api.github.com", "uploads.github.com"];
// Everything the agent may reach, over HTTPS only. Any other host is refused.
export const HOSTS = [
  ...GITHUB,
  "codeload.github.com",
  "raw.githubusercontent.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
  "pypi.org",
  "files.pythonhosted.org",
  "registry.npmjs.org",
  "api.openai.com",
  "api.anthropic.com",
  "api.deepseek.com",
];
const CA = "canvas-egress-v1-ca";
const STAND_IN = /ohs1_[\w-]{43}/;
const MAX_QUERY = 1024 * 1024;

// A second fence. The first is a token that lacks these permissions.
const forbiddenPath =
  /^\/(repos\/[^/]+\/[^/]+|repositories\/\d+)(\/(pulls\/\d+\/merge|merges|transfer|(rulesets|collaborators|keys|hooks)(\/.*)?|branches\/.+\/(protection(\/.*)?|rename)))?$/;
const forbiddenMutation =
  /mergePullRequest|enablePullRequestAutoMerge|enqueuePullRequest|mergeBranch|(update|archive|delete)Repository|BranchProtectionRule|RepositoryRuleset/;
const FORBIDDEN =
  "Agents may not merge or change repository settings. Leave it for a member.";

const allow = { action: "allow", removeHeaders: ["x-http-method-override"] };
const deny = (status, reason) => ({ action: "deny", status, reason });

/** The stand-in a request presents: Bearer, token, or git's Basic. */
function standIn(headers = {}) {
  for (const value of headers.authorization ?? []) {
    const [scheme, rest = ""] = value.split(" ");
    const text = /^basic$/i.test(scheme)
      ? Buffer.from(rest, "base64").toString("latin1")
      : value;
    const found = STAND_IN.exec(text);
    if (found) return found[0];
  }
}

/** The verdict on one request, and the slot whose credential it uses. */
export function decide({ method, host, path, query, headers }, leases, body) {
  const token = standIn(headers);
  if (!token) return { verdict: allow };
  let entry;
  try {
    entry = leases.resolve(token);
  } catch {
    return { verdict: deny(503, "The credential store is unavailable.") };
  }
  if (!entry)
    return {
      verdict: deny(401, "This stand-in expired. Name the secret again."),
    };
  const { name } = entry;
  const refuse = (reason) => ({ name, verdict: deny(403, reason) });
  if (name !== "GITHUB_TOKEN" || entry.repository)
    return refuse(`${name} is registered for its fixed gate route only.`);
  if (!GITHUB.includes(host))
    return refuse(`${name} may only be sent to ${GITHUB.join(", ")}.`);
  if (host !== "github.com" && !["GET", "HEAD"].includes(method)) {
    let plain = "%";
    try {
      plain = decodeURIComponent(path).toLowerCase().replace(/\/$/, "");
    } catch {}
    if (/%|\/\/|\/\.\.?(\/|$)/.test(plain)) return refuse("Unreadable path.");
    if (forbiddenPath.test(plain)) return refuse(FORBIDDEN);
    if (plain === "/graphql") {
      if (body === undefined)
        return { name, verdict: { action: "need_body", max: MAX_QUERY } };
      let text;
      try {
        text = JSON.parse(body).query;
      } catch {}
      if (typeof text !== "string" || query)
        return refuse("Send GraphQL as plain JSON, up to 1 MiB.");
      if (forbiddenMutation.test(text)) return refuse(FORBIDDEN);
    }
  }
  entry.renew();
  return {
    name,
    verdict: { ...allow, cred: "github", credential: entry.value },
  };
}

/** Answer srt-proxy's length-prefixed JSON questions on `link`. */
function answer(link, leases, audit) {
  const waiting = new Map();
  const send = (message) => {
    const data = Buffer.from(JSON.stringify(message));
    const size = Buffer.alloc(4);
    size.writeUInt32BE(data.length);
    link.write(Buffer.concat([size, data]));
  };
  let buffer = Buffer.alloc(0);
  link.on("error", () => {}); // The child's exit is what counts.
  link.on("data", (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.length >= 4 && buffer.length >= 4 + buffer.readUInt32BE(0)) {
      const end = 4 + buffer.readUInt32BE(0);
      const message = JSON.parse(buffer.subarray(4, end).toString("utf8"));
      buffer = buffer.subarray(end);
      if (message.t === "hello") {
        send({
          t: "hello",
          proto: 1,
          allowedDomains: HOSTS.map((host) => host + ":443"),
          deniedDomains: [],
        });
        continue;
      }
      const { id } = message;
      const request = message.t === "body" ? waiting.get(id) : message;
      waiting.delete(id);
      if (!request) continue;
      const body =
        message.t === "body"
          ? message.cut
            ? ""
            : Buffer.from(message.data, "base64").toString("utf8")
          : undefined;
      const { name, verdict } = decide(request, leases, body);
      if (verdict.action === "need_body") {
        waiting.set(id, request);
        // A client that leaves never sends its body; srt-proxy times it out.
        if (waiting.size > 256) waiting.delete(waiting.keys().next().value);
      } else
        audit({
          time: new Date().toISOString(),
          action: "proxy",
          name,
          method: request.method,
          host: request.host,
          path: request.path,
          status: verdict.status ?? "allowed",
        });
      send({ t: "verdict", id, ...verdict });
    }
  });
}

/**
 * Serve the proxy on `socket`, beside the gate's own. The agent trusts the
 * public certificate written next to it; its key stays in the native store.
 */
export async function serveProxy(
  socket,
  store,
  leases,
  { audit, onExit, args = [], env = {} },
) {
  if (!store.read(CA)) {
    const { certPem, keyPem } = generateCa({ cn: "OpenHands agent proxy" });
    store.write(CA, JSON.stringify({ certPem, keyPem }));
  }
  const { certPem, keyPem } = JSON.parse(store.read(CA));
  const certificate = join(dirname(socket), "ca.pem");
  writeFileSync(certificate, certPem);
  chmodSync(certificate, 0o640);

  const srt = fileURLToPath(
    import.meta.resolve("@anthropic-ai/sandbox-runtime/dist/proxy-main.js"),
  );
  const child = spawn(
    process.execPath,
    [
      srt,
      ..."--listen 127.0.0.1:0 --decider-fd 3 --ca-fd 4".split(" "),
      ...args,
    ],
    { env, stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"] },
  );
  answer(child.stdio[3], leases, audit);
  child.stdio[4].on("error", () => {}).end(keyPem + certPem);
  const port = await new Promise((resolve, reject) => {
    let log = "";
    child.once("error", reject);
    child.once("exit", () => reject(Error("The proxy did not start")));
    child.stderr.on("data", (chunk) => {
      log = (log + chunk).slice(-4096);
      const found = /serving 127\.0\.0\.1:(\d+)/.exec(log);
      if (found) resolve(found[1]);
    });
  });
  const server = createServer((client) => {
    const upstream = connect(port, "127.0.0.1");
    client.pipe(upstream).pipe(client);
    client.on("error", () => upstream.destroy());
    upstream.on("error", () => client.destroy());
  });
  child.once("exit", () => {
    server.close();
    onExit?.();
  });
  // The caller already owns the gate socket, so one left here is stale.
  rmSync(socket, { force: true });
  server.listen(socket);
  await once(server, "listening");
  chmodSync(socket, 0o660);
  return child;
}
