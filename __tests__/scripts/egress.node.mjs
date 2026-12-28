import assert from "node:assert/strict";
import { request } from "node:http";
import { test } from "node:test";
import { render } from "../../deploy/egress/hosts/render.mjs";
import { fixture } from "./egress-fixture.mjs";

function call(
  f,
  token,
  path = "/github/user",
  body = "",
  host = "gate",
  scheme = "Bearer",
) {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        socketPath: f.socket,
        host,
        path,
        agent: false,
        method: body || path === "/mint" ? "POST" : "GET",
        headers: {
          host,
          authorization: scheme + " " + token,
          "content-type": "application/json",
        },
      },
      async (res) => {
        let data = "";
        for await (const chunk of res) data += chunk;
        assert.ok(f.clean([res.headers, data, f.audit]));
        resolve({ status: res.statusCode, data });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

test("GitHub request, sliding idle expiry and gate restart", async (t) => {
  const f = await fixture(t);
  const ref = f.register();
  const { data: token } = await call(f, ref, "/mint");
  assert.match(token, /^ohs1_[\w-]{43}$/);
  f.advance(14);
  assert.deepEqual(await call(f, token), {
    status: 200,
    data: '{"login":"fixture"}',
  });
  assert.deepEqual(f.seen, [["api.github.com", "/user", true, false]]);
  f.advance(14);
  assert.equal((await call(f, token)).status, 200);
  f.advance(15);
  assert.equal((await call(f, token)).status, 401);
  const fresh = (await call(f, ref, "/mint")).data;
  await f.restart();
  assert.equal((await call(f, fresh)).status, 401);
  assert.equal((await call(f, ref, "/mint")).status, 200);
  assert.ok(f.audit.length > 0);
  assert.ok(!JSON.stringify(f.audit).includes(token));
});

test("rotation and native deletion retire references and live leases", async (t) => {
  const f = await fixture(t);
  const ref = f.register();
  const token = (await call(f, ref, "/mint")).data;
  const next = f.register();
  assert.equal((await call(f, token)).status, 401);
  assert.equal((await call(f, ref, "/mint")).status, 401);
  const second = (await call(f, next, "/mint")).data;
  f.remove();
  assert.equal((await call(f, second)).status, 401);
  assert.equal((await call(f, next, "/mint")).status, 401);
  assert.equal(f.seen.length, 0);
});

test("only policy routes and matching headers reach a destination", async (t) => {
  const f = await fixture(t);
  assert.throws(() => f.register("DATABASE_URL"));
  const ref = f.register();
  const token = (await call(f, ref, "/mint")).data;
  const body = JSON.stringify({ model: "gpt-4o-mini", messages: [] });
  assert.equal(
    (await call(f, token, "/openai/v1/chat/completions", body)).status,
    403,
  );
  assert.equal((await call(f, token, "/github/user?token=x")).status, 403);
  assert.equal((await call(f, ref)).status, 401);
  assert.equal(f.seen.length, 0);
  const chat = (await call(f, f.register("OPENAI_API_KEY"), "/mint")).data;
  assert.equal(
    (await call(f, chat, "/openai/v1/chat/completions", body)).status,
    200,
  );
  assert.deepEqual(f.seen, [
    ["api.openai.com", "/v1/chat/completions", true, false],
  ]);
});

test("no upstream redirects, header relay or reflected secret", async (t) => {
  const f = await fixture(t);
  const token = (await call(f, f.register(), "/mint")).data;
  for (const mode of ["redirect", "echo"]) {
    f.mode(mode);
    assert.equal((await call(f, token)).status, 502);
  }
  assert.equal(f.seen.length, 2);
});

test("ordinary curl through the agent socket", async (t) => {
  const f = await fixture(t);
  const { spawn } = await import("node:child_process");
  const { once } = await import("node:events");
  const token = (await call(f, f.register(), "/mint")).data;
  const child = spawn("curl", [
    "-q",
    "--noproxy",
    "*",
    "-fsS",
    "--unix-socket",
    f.socket,
    "-H",
    "@-",
    "http://gate/github/user",
  ]);
  child.stdin.end("Authorization: Bearer " + token + "\n");
  let output = "";
  child.stdout.on("data", (chunk) => {
    output += chunk;
  });
  assert.equal((await once(child, "close"))[0], 0);
  assert.ok(f.clean(output));
  assert.equal(JSON.parse(output).login, "fixture");
  assert.equal(f.seen[0][2], true);
});

test("a late response cannot revive an expired lease", async (t) => {
  const f = await fixture(t);
  const token = (await call(f, f.register(), "/mint")).data;
  f.advance(14);
  f.mode("slow");
  assert.equal((await call(f, token)).status, 200);
  assert.equal((await call(f, token)).status, 401);
});

test("normal GitHub reads require both opt-ins and only return projected data", async (t) => {
  const repo = "lab/sample";
  const path = "/repos/lab/sample/pulls/7";
  const f = await fixture(t, repo);
  const mint = async (scope) =>
    call(f, f.register("GITHUB_TOKEN", scope), "/mint");
  const query = (token, url = path, scheme = "token") =>
    call(f, token, url, "", "api.github.com", scheme);
  assert.equal((await query((await mint()).data, path, "Bearer")).status, 403);
  assert.equal((await mint("lab/other")).status, 401);
  const token = (await mint(repo)).data;
  assert.equal((await call(f, token)).status, 403);
  assert.equal((await call(f, token, path)).status, 403);
  for (const other of [
    "/repos/lab/other/pulls/7",
    path + "/reviews",
    path + "/files?per_page=100&page=31",
  ])
    assert.equal((await query(token, other)).status, 403);
  assert.equal(
    (await call(f, token, path, "{}", "api.github.com")).status,
    403,
  );
  assert.equal(f.seen.length, 0);
  const pr = JSON.parse((await query(token)).data);
  assert.equal(pr.head.sha, "a".repeat(64));
  assert.equal(pr.body, undefined);
  assert.equal(pr.changed_files, 101);
  for (const page of [1, 2]) {
    const files = JSON.parse(
      (await query(token, path + "/files?per_page=100&page=" + page, "Bearer"))
        .data,
    );
    assert.equal(files.length, page === 1 ? 100 : 1);
    assert.equal(files[0].patch, undefined);
  }
  assert.equal(f.seen.length, 3);
  assert.ok(
    f.seen.every(
      ([host, , accepted, inBody]) =>
        host === "api.github.com" && accepted && !inBody,
    ),
  );
  f.mode("redirect");
  assert.equal((await query(token)).status, 502);
  f.mode("echo");
  assert.equal((await query(token)).status, 502);
  f.remove();
  assert.equal((await query(token)).status, 401);
});

test("repository registration is unusable without an enabled gate", async (t) => {
  const f = await fixture(t);
  const ref = f.register("GITHUB_TOKEN", "lab/sample");
  assert.equal((await call(f, ref, "/mint")).status, 401);
  assert.equal(f.seen.length, 0);
});

const reports = {
  name: "OH_HOST_REPORTS",
  host: "reports.example.test",
  path: "/v1/status",
};
const feed = {
  name: "OH_HOST_FEED",
  host: "feed.example.test",
  path: "/v2/items",
};
const routes = JSON.stringify([reports, feed]);

test("guest relay pairs each approved SNI, authority and exact URL", () => {
  const { hosts, haproxy } = render(routes);
  assert.equal(
    hosts,
    "127.0.0.1 localhost reports.example.test feed.example.test\n::1 localhost\n",
  );
  for (const [i, { host, path }] of [reports, feed].entries()) {
    assert.ok(
      haproxy.includes("acl s" + i + " ssl_fc_sni -m str " + host + "\n"),
    );
    assert.ok(
      haproxy.includes("acl h" + i + " req.hdr(host) -m str " + host + "\n"),
    );
    assert.ok(haproxy.includes("acl p" + i + " url -m str " + path + "\n"));
  }
  assert.ok(haproxy.includes("deny unless s0 h0 p0 or s1 h1 p1\n"));
  assert.ok(!hosts.includes("github"));
  assert.ok(render(routes, "lab/sample").hosts.includes("api.github.com"));
  assert.throws(() => render(routes, "bad"));
  for (const invalid of [
    { host: "*.example.test" },
    { host: "api.github.com" },
    { host: "127.0.0.1" },
    { name: "GITHUB_TOKEN" },
    { path: "/mint" },
    { path: "/reports?x=1" },
    { header: "X-Other" },
  ])
    assert.throws(() => render(JSON.stringify([{ ...reports, ...invalid }])));
  assert.throws(() => render(JSON.stringify([reports, reports])));
  assert.throws(() => render(undefined));
});

test("approved hosts require the corresponding lease, GET, path and Bearer", async (t) => {
  const f = await fixture(t, undefined, routes);
  const mint = async (grant) =>
    (await call(f, f.registerHost(grant), "/mint")).data;
  const first = await mint(reports);
  const second = await mint(feed);
  for (const [token, grant] of [
    [first, reports],
    [second, feed],
  ]) {
    assert.deepEqual(await call(f, token, grant.path, "", grant.host), {
      status: 200,
      data: '{"status":"synthetic"}',
    });
  }
  assert.deepEqual(
    f.seen,
    [reports, feed].map((g) => [g.host, g.path, true, false]),
  );
  const get = (token, host = reports.host, path = reports.path, scheme) =>
    call(f, token, path, "", host, scheme);
  assert.equal((await get("")).status, 401);
  assert.equal((await get(second)).status, 403);
  assert.equal((await get(first, feed.host)).status, 403);
  assert.equal((await get(first, reports.host, feed.path)).status, 403);
  assert.equal(
    (await get(first, reports.host, reports.path, "token")).status,
    401,
  );
  assert.equal(
    (await call(f, first, reports.path, "{}", reports.host)).status,
    403,
  );
  assert.equal(f.seen.length, 2);
  for (const mode of ["redirect", "echo"]) {
    f.mode(mode);
    assert.equal((await get(first)).status, 502);
  }
  assert.ok(f.clean([f.audit, f.host("GET")]));
});

test("host rotation, restart, idle expiry, changed grant and revocation", async (t) => {
  const f = await fixture(t, undefined, routes);
  const ref = f.registerHost(reports);
  const mint = (ref) => call(f, ref, "/mint");
  const read = async (token) =>
    (await call(f, token, reports.path, "", reports.host)).status;
  const first = (await mint(ref)).data;
  const initial = f.host("GET").body.grants[0];
  const next = f.registerHost(initial);
  assert.equal(f.host("DELETE", initial).status, 409);
  assert.equal((await mint(ref)).status, 401);
  assert.equal(await read(first), 401);
  const lease = (await mint(next)).data;
  assert.equal(await read(lease), 200);
  await f.restart();
  assert.equal(await read(lease), 401);
  const fresh = (await mint(next)).data;
  f.advance(15);
  assert.equal(await read(fresh), 401);
  await f.restart(JSON.stringify([{ ...reports, path: "/v2/status" }]));
  assert.equal((await mint(next)).status, 401);
  assert.equal(f.host("GET").status, 409);
  await f.restart(routes);
  const last = (await mint(next)).data;
  assert.equal(f.host("DELETE", f.host("GET").body.grants[0]).status, 204);
  assert.equal(await read(last), 401);
  assert.equal((await mint(next)).status, 401);
  assert.equal(f.seen.length, 1);
});
