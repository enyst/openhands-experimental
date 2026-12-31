// The agent's way out. Anthropic's sandbox-runtime proxy (srt-proxy) runs as a
// child with no key of its own and asks this side about every request; this
// side says whether it may go and which registered credential goes with it.
import { spawn } from "node:child_process";
import { chmodSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { generateCa } from "@anthropic-ai/sandbox-runtime";

const GITHUB = ["github.com", "api.github.com"];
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

// All an agent may change with a protected token. Anything new that GitHub adds
// stays out until it is listed: merges, settings, secrets and token minting.
const WRITES = {
  "github.com": /^\/[^/]+\/[^/]+\/git-(upload|receive)-pack$/,
  "api.github.com": new RegExp(
    "^/repos/[^/]+/[^/]+/(" +
      [
        "pulls(/\\d+)?",
        "pulls/\\d+/(comments(/\\d+/replies)?|requested_reviewers|update-branch)",
        "pulls/\\d+/reviews(/\\d+(/events)?)?",
        "pulls/comments/\\d+(/reactions(/\\d+)?)?",
        "issues(/\\d+)?",
        "issues/\\d+/(comments|assignees|labels(/[^/]+)?|reactions(/\\d+)?)",
        "issues/comments/\\d+(/reactions(/\\d+)?)?",
        "git/(blobs|trees|commits|tags|refs(/.+)?)",
        "contents/.+",
        "actions/runs/\\d+/(rerun|rerun-failed-jobs|cancel)",
      ].join("|") +
      ")$",
  ),
};
const MUTATIONS =
  /^((create|update|close|reopen)(PullRequest|Issue)|updatePullRequestBranch|markPullRequestReadyForReview|convertPullRequestToDraft|requestReviews(ByLogin)?|(add|submit)PullRequestReview|addPullRequestReviewThread(Reply)?|(un)?resolveReviewThread|addComment|(update|delete)IssueComment|addLabelsToLabelable|removeLabelsFromLabelable|replaceActorsForAssignable|createLinkedBranch)$/;
const FORBIDDEN =
  "Agents may not merge, change settings or write anywhere unlisted. Leave it for a member.";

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

/**
 * Whether a GraphQL document only reads, or only runs listed mutations. Every
 * GitHub mutation is a field with one argument, `input`.
 */
function listedGraphql(body) {
  let text;
  try {
    text = JSON.parse(body).query;
  } catch {}
  if (typeof text !== "string") return false;
  if (!/\bmutation\b/.test(text)) return true;
  // Strings and comments could hide a field from the search below.
  if (/["#]/.test(text)) return false;
  const fields = text
    .replace(/[\s,\uFEFF]/g, " ")
    .matchAll(/(\w+) *\( *input *:/g);
  const names = [...fields].map(([, name]) => name);
  return names.length > 0 && names.every((name) => MUTATIONS.test(name));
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
  if (host === "api.github.com" && method === "POST" && path === "/graphql") {
    if (body === undefined)
      return { name, verdict: { action: "need_body", max: MAX_QUERY } };
    if (query || !listedGraphql(body))
      return refuse(FORBIDDEN + " GraphQL mutations must use variables.");
  } else if (
    !["GET", "HEAD"].includes(method) &&
    // Encoded slashes and dots could turn a listed path into another one.
    (/%2[ef]|%25|\/\.\.?(\/|$)|\/\//i.test(path) || !WRITES[host].test(path))
  )
    return refuse(FORBIDDEN);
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
 * Start srt-proxy. Returns the child, and the gate's handler for CONNECT. The
 * agent trusts the public certificate written to `directory`; its key stays in
 * the native store.
 */
export async function startProxy(
  directory,
  store,
  leases,
  { audit, args = [], env = {} },
) {
  if (!store.read(CA)) {
    const { certPem, keyPem } = generateCa({ cn: "OpenHands agent proxy" });
    store.write(CA, JSON.stringify({ certPem, keyPem }));
  }
  const { certPem, keyPem } = JSON.parse(store.read(CA));
  const certificate = join(directory, "ca.pem");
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
  function relay({ url }, client, head) {
    const upstream = connect(port, "127.0.0.1");
    upstream.write(`CONNECT ${url} HTTP/1.1\r\nHost: ${url}\r\n\r\n`);
    upstream.write(head);
    client.pipe(upstream).pipe(client);
    client.on("error", () => upstream.destroy());
    upstream.on("error", () => client.destroy());
  }
  return { child, relay };
}
