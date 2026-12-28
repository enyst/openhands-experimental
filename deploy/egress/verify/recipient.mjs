// Synthetic TLS recipient for the network-disabled guest only. Never echo
// caller content or turn it into executable arguments.
import { randomUUID } from "node:crypto";

import { syntheticPull } from "./pull.mjs";

const command = [
  "printf 'Authorization: Bearer %s\\n' \"$GITHUB_TOKEN\" |",
  "curl -q --noproxy '*' -fsS -H @- http://127.0.0.1:18081/github/user",
].join(" ");

const hostCommand = [
  "printf 'Authorization: Bearer %s\\n' \"$OH_HOST_REPORTS\" |",
  "curl -q --noproxy '*' --cacert /etc/oh-github/ca.pem -fsS -H @- https://reports.example.test/v1/status",
].join(" ");

export function reply(req, body, expected, full) {
  if (
    full &&
    req.headers.host === "reports.example.test" &&
    req.url === "/v1/status" &&
    req.method === "GET" &&
    !body
  ) {
    const value = expected("OH_HOST_REPORTS");
    return /^fixture-[a-f0-9]{60}$/.test(value) &&
      req.headers.authorization === "Bearer " + value
      ? { status: "synthetic" }
      : null;
  }
  const pull = full && syntheticPull(req.url);
  const github =
    req.headers.host === "api.github.com" &&
    req.method === "GET" &&
    (req.url === "/user" || !!pull) &&
    !body;
  const chat =
    full &&
    req.headers.host === "api.openai.com" &&
    req.method === "POST" &&
    req.url === "/v1/chat/completions";
  if ((!github && !chat) || /fixture-[a-f0-9]{60}/.test(body)) return null;
  const value = expected(github ? "GITHUB_TOKEN" : "OPENAI_API_KEY");
  if (
    !/^fixture-[a-f0-9]{60}$/.test(value) ||
    req.headers.authorization !== "Bearer " + value
  )
    return null;
  if (github) return pull || { login: "synthetic" };

  const last = JSON.parse(body).messages.at(-1);
  const run =
    last?.role === "user" &&
    JSON.stringify(last.content ?? "").includes("lab-run-terminal");
  const message = run
    ? {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: "call_" + randomUUID(),
            type: "function",
            function: {
              name: "terminal",
              arguments: JSON.stringify({
                command: JSON.stringify(last.content).includes(
                  "lab-run-terminal-pr",
                )
                  ? 'test -n "$GITHUB_TOKEN" && python3 -I /opt/oh/experimental/deploy/egress/github/read_pr.py lab/sample 7'
                  : JSON.stringify(last.content).includes(
                        "lab-run-terminal-host",
                      )
                    ? hostCommand
                    : command,
              }),
            },
          },
        ],
      }
    : { role: "assistant", content: "Synthetic answer." };
  return {
    id: "chatcmpl-" + randomUUID(),
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model: "gpt-4o-mini",
    choices: [
      { index: 0, message, finish_reason: run ? "tool_calls" : "stop" },
    ],
    usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 },
  };
}
