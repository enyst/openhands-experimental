import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import {
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer as createHttp } from "node:http";
import { createServer as createHttps } from "node:https";
import { connect, createServer as createTcp } from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { manage, listen } from "../../front/egress.mjs";
import { registry } from "../../front/egress-policy.mjs";
import { decide } from "../../front/proxy.mjs";

const run = promisify(execFile);
const VALUE = "synthetic-github-token";
const store = () => {
  const entries = new Map();
  return {
    read: (key) => entries.get(key) ?? null,
    write: (key, value) => entries.set(key, value),
    remove: (key) => entries.delete(key),
  };
};

test("the verdict on each request", () => {
  const keys = store();
  let now = 0;
  const leases = registry(keys, () => now, "lab/sample");
  const mint = (name, ...rest) =>
    leases.mint(manage(keys, "set", name, VALUE, ...rest));
  let token = mint("GITHUB_TOKEN");
  const ask = (method, path, { host = "api.github.com", body, query } = {}) => {
    const headers = { authorization: ["token " + token] };
    return decide({ method, host, path, query, headers }, leases, body).verdict;
  };
  const status = (...args) => ask(...args).status ?? ask(...args).action;

  assert.equal(ask("GET", "/user").credential, VALUE);
  assert.equal(status("POST", "/repos/a/b/pulls"), "allow");
  assert.equal(status("PUT", "/repos/a/b/contents/my%20file"), "allow");
  assert.equal(status("GET", "/repos/a/b/pulls/3/merge"), "allow");
  assert.equal(status("GET", "/simple/", { host: "pypi.org" }), 403);
  assert.equal(
    status("POST", "/a/b.git/git-receive-pack", { host: "github.com" }),
    "allow",
  );
  for (const [method, path, host] of [
    ["PUT", "/repos/a/b/pulls/3/merge"],
    ["PUT", "/repos/a/b/pulls/3/merge-async"],
    ["PUT", "/agents/repos/a/b/pulls/3/agent-merge"],
    ["PUT", "/repos/a/b/pulls/3/%6Derge"],
    ["PUT", "/repos/a/b/contents/x/../../pulls/3/merge"],
    ["PUT", "/repos/a/b/contents/x/%2e%2e/%2E%2e/pulls/3/merge"],
    ["PUT", "/repos/a/b/contents/x%2f..%2f..%2fpulls/3/merge"],
    ["PUT", "/repositories/12/pulls/3/merge"],
    ["POST", "/repos/a/b/merges"],
    ["POST", "/repos/a/b/merge-upstream"],
    ["POST", "/repos/a/b/stacks"],
    ["DELETE", "/repos/a/b"],
    ["PUT", "/repos/a/b/branches/main/protection"],
    ["PUT", "/repos/a/b/actions/secrets/X"],
    ["PUT", "/orgs/a/memberships/b"],
    ["POST", "/app/installations/1/access_tokens"],
    ["POST", "/graphql/"],
    ["POST", "/session", "github.com"],
  ])
    assert.equal(status(method, path, { host }), 403, path);

  const graphql = (query, extra) =>
    status("POST", "/graphql", { body: JSON.stringify({ query }), ...extra });
  assert.equal(status("POST", "/graphql"), "need_body");
  assert.equal(graphql("query { viewer { login } }"), "allow");
  const create =
    "mutation New($input: CreatePullRequestInput!) { createPullRequest(input: $input) { pullRequest { url } } ";
  assert.equal(graphql(create + "}"), "allow");
  for (const query of [
    create + "mergePullRequest(input: $m) { clientMutationId } }",
    create + "x:\nmergePullRequest\uFEFF(,input,:$m) { clientMutationId } }",
    create + "} fragment F on Mutation { mergeSomehow(input: $m) { id } }",
    create + 'addComment(input: {body: "#"}) mergeSomehow(input: $m) }',
    create + "mergePullRequest # \n (input: $m) }",
    "mutation { enablePullRequestAutoMerge }",
  ])
    assert.equal(graphql(query), 403, query);
  assert.equal(graphql("{ viewer }", { query: "query=x" }), 403);
  assert.equal(status("POST", "/graphql", { body: "\x1f\x8b" }), 403);

  now += 15 * 60_000;
  assert.equal(status("GET", "/user"), 401);
  token = mint("GITHUB_TOKEN", "lab/sample");
  assert.equal(status("GET", "/user"), 403, "a one-repository grant stays one");
  token = mint("OPENAI_API_KEY");
  assert.equal(status("GET", "/user"), 403);
  assert.equal(
    decide({ method: "GET", host: "pypi.org", path: "/" }, leases).verdict
      .credential,
    undefined,
  );
});

/** A stand-in for GitHub: real git over TLS, and an API that says hello. */
async function github(t, directory) {
  const pem = join(directory, "lab.pem");
  await run("openssl", [
    ..."req -x509 -newkey rsa:2048 -nodes -subj /CN=lab -days 1".split(" "),
    ..."-addext subjectAltName=DNS:github.com,DNS:api.github.com".split(" "),
    ...["-keyout", pem, "-out", pem + ".crt"],
  ]);
  await run("git", ["init", "-q", "--bare", "lab/sample.git"], {
    cwd: directory,
  });
  await run("git", ["config", "http.receivepack", "true"], {
    cwd: join(directory, "lab/sample.git"),
  });
  const seen = [];
  const basic =
    "Basic " + Buffer.from("x-access-token:" + VALUE).toString("base64");
  const origin = createHttps(
    {
      key: readFileSync(pem),
      cert: readFileSync(pem + ".crt"),
    },
    (req, res) => {
      const { host, authorization } = req.headers;
      seen.push([host, req.method, req.url, authorization]);
      if (host === "api.github.com") {
        let body = "";
        req.on("data", (chunk) => (body += chunk));
        req.on("end", () => res.end(JSON.stringify({ got: body })));
        return;
      }
      if (authorization !== basic)
        return res.writeHead(401, { "www-authenticate": "Basic" }).end();
      const url = new URL(req.url, "https://github.com");
      const cgi = spawn("git", ["http-backend"], {
        env: {
          ...process.env,
          GIT_PROJECT_ROOT: directory,
          GIT_HTTP_EXPORT_ALL: "1",
          REMOTE_USER: "lab",
          REQUEST_METHOD: req.method,
          PATH_INFO: url.pathname,
          QUERY_STRING: url.search.slice(1),
          CONTENT_TYPE: req.headers["content-type"] ?? "",
          HTTP_CONTENT_ENCODING: req.headers["content-encoding"] ?? "",
        },
      });
      req.pipe(cgi.stdin);
      const chunks = [];
      cgi.stdout.on("data", (chunk) => chunks.push(chunk));
      cgi.on("close", () => {
        const all = Buffer.concat(chunks);
        const end = all.indexOf("\r\n\r\n");
        for (const line of all.subarray(0, end).toString().split("\r\n")) {
          const [name, value] = line.split(": ");
          if (name === "Status") res.statusCode = parseInt(value, 10);
          else res.setHeader(name, value);
        }
        res.end(all.subarray(end + 4));
      });
    },
  );
  // srt-proxy refuses private addresses, so the lab sits behind a parent proxy.
  const parent = createHttp().on("connect", (_req, client, head) => {
    const upstream = connect(origin.address().port, "127.0.0.1", () => {
      client.write("HTTP/1.1 200 OK\r\n\r\n");
      upstream.write(head);
      client.pipe(upstream).pipe(client);
    });
    client.on("error", () => upstream.destroy());
    upstream.on("error", () => client.destroy());
  });
  for (const server of [origin, parent]) {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => {
      server.closeAllConnections();
      server.close();
    });
  }
  return {
    seen,
    proxy: {
      args: ["--parent-proxy", "http://127.0.0.1:" + parent.address().port],
      env: { NODE_EXTRA_CA_CERTS: pem + ".crt" },
    },
  };
}

test("real git and curl work, and only the origin sees the token", async (t) => {
  const directory = realpathSync(mkdtempSync("/tmp/oh-proxy-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const { seen, proxy } = await github(t, directory);
  const keys = store();
  const audit = [];
  const gateSocket = join(directory, "gate.sock");
  const gate = await listen(gateSocket, keys, {
    proxy,
    audit: (event) => audit.push(event),
  });
  t.after(() => {
    gate.close();
    gate.proxy.kill();
  });

  // What oh-box-route.service does with socat.
  const route = createTcp((client) => {
    const gateway = connect(gateSocket);
    client.pipe(gateway).pipe(client);
    client.on("error", () => gateway.destroy());
    gateway.on("error", () => client.destroy());
  });
  route.listen(0, "127.0.0.1");
  await once(route, "listening");
  t.after(() => route.close());

  const curl = async (...args) =>
    (await run("curl", ["-q", "-sS", ...args], { cwd: directory, env })).stdout;
  const env = {
    PATH: process.env.PATH,
    HOME: directory,
    HTTPS_PROXY: "http://127.0.0.1:" + route.address().port,
    CURL_CA_BUNDLE: join(directory, "ca.pem"),
    GIT_SSL_CAINFO: join(directory, "ca.pem"),
    GIT_TERMINAL_PROMPT: "0",
  };
  const reference = manage(keys, "set", "GITHUB_TOKEN", VALUE);
  env.GITHUB_TOKEN = await curl(
    ...["--noproxy", "*", "--unix-socket", gateSocket, "-X", "POST"],
    ...["-H", "Authorization: Bearer " + reference, "http://gate/mint"],
  );
  assert.match(env.GITHUB_TOKEN, /^ohs1_/);

  const { stdout, stderr } = await run(
    "sh",
    [
      "-ec",
      `git config --global credential.helper '!f() { echo username=x; echo "password=$GITHUB_TOKEN"; }; f'
       git config --global user.email lab@example.test
       git config --global user.name lab
       git clone -q https://github.com/lab/sample work
       cd work
       echo hello > README
       git add README
       git commit -qm first
       git push -q origin HEAD:topic
       git ls-remote origin topic`,
    ],
    { cwd: directory, env },
  );
  assert.match(stdout, /refs\/heads\/topic/);

  const auth = ["-H", "Authorization: Bearer " + env.GITHUB_TOKEN];
  const api = "https://api.github.com/repos/lab/sample/pulls";
  assert.equal(await curl(...auth, "-d", "a pull", api), '{"got":"a pull"}');
  assert.deepEqual(seen.at(-1), [
    ...["api.github.com", "POST", "/repos/lab/sample/pulls", "Bearer " + VALUE],
  ]);
  const query = JSON.stringify({ query: "{ viewer { login } }" });
  const graphql = "https://api.github.com/graphql";
  assert.deepEqual(JSON.parse(await curl(...auth, "-d", query, graphql)), {
    got: query,
  });

  const count = seen.length;
  const refused = await curl(...auth, "-X", "PUT", api + "/1/merge");
  assert.match(refused, /may not merge/);
  await curl(...auth, "-X", "PUT", api + "/1/merge-async");
  const merge = JSON.stringify({
    query: "mutation { mergePullRequest(input: $i) }",
  });
  assert.match(await curl(...auth, "-d", merge, graphql), /may not merge/);
  await assert.rejects(curl("https://example.com/"), /403/);
  // Another Host must not carry an API path past the rules for its host.
  await curl(
    ...[...auth, "-X", "PUT", "-H", "Host: api.github.com"],
    "https://github.com/repos/lab/sample/pulls/1/merge",
  );
  assert.equal(seen.length, count, "nothing refused reached the origin");

  assert.ok(!JSON.stringify(seen).includes("ohs1_"));
  const visible = [stdout, stderr, refused, audit, env];
  assert.ok(!JSON.stringify(visible).includes(VALUE));
  assert.ok(!JSON.stringify(audit).includes("ohs1_"));
  assert.ok(audit.some((event) => event.path?.endsWith("/git-receive-pack")));
});
