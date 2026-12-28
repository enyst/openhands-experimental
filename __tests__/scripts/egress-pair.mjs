// Paired runtime verification. Pass references over the child's stdin.
// The synthetic value never crosses that process boundary.
import { spawn } from "node:child_process";
import { once } from "node:events";
import assert from "node:assert/strict";
import { fixture } from "./egress-fixture.mjs";

const cleanup = [];
try {
  const f = await fixture({ after: (fn) => cleanup.unshift(fn) });
  const [command, ...args] = process.argv.slice(2);
  const child = spawn(command, args, { stdio: ["pipe", "inherit", "inherit"] });
  child.stdin.end(
    JSON.stringify({
      socket: f.socket,
      github: f.register(),
      openai: f.register("OPENAI_API_KEY"),
    }),
  );
  const [code] = await once(child, "close");
  assert.equal(code, 0);
  assert.ok(f.seen.length >= 2);
  assert.ok(f.seen.every(([, , authorized, inBody]) => authorized && !inBody));
  assert.ok(f.seen.some(([host]) => host === "api.github.com"));
  assert.ok(f.seen.some(([host]) => host === "api.openai.com"));
  console.log("Both local HTTPS recipients confirmed header-only delivery.");
} finally {
  for (const fn of cleanup) await fn();
}
