// Synthetic TLS recipient for the network-disabled guest only. Never echo
// caller content or turn it into executable arguments.
import { randomUUID } from "node:crypto";

const command = [
  "printf 'Authorization: Bearer %s\\n' \"$GITHUB_TOKEN\" |",
  "curl -q --noproxy '*' -fsS -H @- http://127.0.0.1:18081/github/user",
].join(" ");

export function reply(req, body, expected, full) {
  const github =
    req.headers.host === "api.github.com" &&
    req.method === "GET" &&
    req.url === "/user" &&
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
  if (github) return { login: "synthetic" };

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
              arguments: JSON.stringify({ command }),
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
