import { test } from "node:test";
import assert from "node:assert/strict";
import { reply } from "./recipient.mjs";

const key = "fixture-" + "a".repeat(60);
const headers = { host: "api.openai.com", authorization: "Bearer " + key };
const request = { method: "POST", url: "/v1/chat/completions", headers };
const chat = (role, content) =>
  JSON.stringify({ model: "gpt-4o-mini", messages: [{ role, content }] });

test("only the expected synthetic slot can authorize a fixture request", () => {
  const github = {
    method: "GET",
    url: "/user",
    headers: { ...headers, host: "api.github.com" },
  };
  assert.deepEqual(
    reply(github, "", () => key, false),
    { login: "synthetic" },
  );
  assert.equal(
    reply(request, chat("user", "hello"), () => key, false),
    null,
  );
  assert.equal(
    reply(request, chat("user", "hello"), () => null, true),
    null,
  );
  assert.equal(
    reply(request, chat("user", key), () => key, true),
    null,
  );
  assert.equal(
    reply(
      request,
      chat("user", "hello"),
      () => "fixture-" + "b".repeat(60),
      true,
    ),
    null,
  );
});

test("a single fixed terminal request, then a redaction-safe answer", () => {
  const respond = (role, content) =>
    reply(request, chat(role, content), () => key, true).choices[0];
  const first = respond("user", [{ type: "text", text: "lab-run-terminal" }]);
  const tool = first.message.tool_calls[0].function;
  assert.equal(tool.name, "terminal");
  const { command } = JSON.parse(tool.arguments);
  assert.match(command, /127\.0\.0\.1:18081\/github\/user/);
  assert.ok(!command.includes(key));
  assert.equal(respond("tool", "lab-run-terminal").finish_reason, "stop");
  assert.equal(respond("user", "hello").finish_reason, "stop");
});

test("approved host terminal GET uses only the named stand-in", () => {
  const reports = {
    method: "GET",
    url: "/v1/status",
    headers: { ...headers, host: "reports.example.test" },
  };
  const expected = (name) => (name === "OH_HOST_REPORTS" ? key : null);
  assert.deepEqual(reply(reports, "", expected, true), { status: "synthetic" });
  assert.equal(reply(reports, "", expected, false), null);
  assert.equal(
    reply(reports, "", () => null, true),
    null,
  );
  const tool = reply(
    request,
    chat("user", "lab-run-terminal-host"),
    () => key,
    true,
  ).choices[0].message.tool_calls[0].function;
  const { command } = JSON.parse(tool.arguments);
  assert.match(command, /OH_HOST_REPORTS/);
  assert.match(
    command,
    /--cacert .*https:\/\/reports.example.test\/v1\/status/,
  );
  assert.ok(!command.includes(key));
});
