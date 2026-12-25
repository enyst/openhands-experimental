#!/usr/bin/env node
/**
 * Bounded stand-in for a Slack workspace, so a verification run can connect
 * Slack on Settings > Connections (bridges/) without a real workspace. The
 * front, its bridge, keyring, queue and agent-server are real; only Slack is
 * stood in, by the stand-in the product's own tests use
 * (__tests__/scripts/slack-stand-in.mjs).
 *
 *   node .agents/skills/verify-openhands/scripts/fixtures/slack-standin.mjs \
 *     --run "$OH_VERIFY_RUN" [--seconds 1800]
 *
 * The product has no switch for Slack's address. The fixture puts a preload
 * into the run's launcher environment (NODE_OPTIONS) that sends calls to
 * https://slack.com/api to the stand-in, and takes it out again on exit;
 * `control-openhands restart` makes Canvas use it. Start sign-in-standin.mjs
 * first: connections need member sign-in and a keyring.
 *
 * Connect with the bot token `xoxb-stand-in` and the app token
 * `xapp-stand-in`. The workspace is "QA Workshop"; its people are dana
 * (UDANA), rosa (UROSA), the guest gustav (UGUEST) and two called sam.
 *
 *   node .../slack-standin.mjs say --run "$OH_VERIFY_RUN" --as UDANA \
 *     [--channel C1|D1] [--thread <ts>] "<@UBOT> hello"
 *
 * says something and prints its `ts` once the bridge acknowledged it (a
 * channel whose id starts with D is a direct message; <@UBOT> mentions the
 * bot);
 *
 *   node .../slack-standin.mjs posts --run "$OH_VERIFY_RUN"
 *
 * prints what the bridge posted and its reactions. Stop with SIGTERM.
 */

import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { startSlackStandIn } from "../../../../../__tests__/scripts/slack-stand-in.mjs";
import { applyEnv } from "./sign-in-standin.mjs";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    run: { type: "string" },
    seconds: { type: "string", default: "1800" },
    as: { type: "string", default: "UDANA" },
    channel: { type: "string", default: "C1" },
    thread: { type: "string" },
  },
});
if (!values.run) throw new Error("--run is required.");
const priv = join(resolve(values.run), "private");
const dir = join(priv, "slack-standin");
const stateFile = join(dir, "standin.json");
const envFile = join(priv, "launcher-env.json");
const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));

const [command, text] = positionals;
if (command) {
  const { origin } = readJson(stateFile);
  const body = {
    user: values.as,
    text,
    channel: values.channel,
    thread_ts: values.thread,
  };
  const response = await fetch(
    `${origin}/control/${command === "say" ? "say" : "posts"}`,
    { method: "POST", body: JSON.stringify(body) },
  );
  console.log(JSON.stringify(await response.json(), null, 2));
} else {
  const slack = await startSlackStandIn();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const preload = join(dir, "preload.mjs");
  writeFileSync(
    preload,
    `const real = globalThis.fetch;
globalThis.fetch = (input, init) =>
  real(
    typeof input === "string"
      ? input.replace(/^https:\\/\\/slack\\.com\\/api/, "${slack.origin}/api")
      : input,
    init,
  );
`,
  );
  const saveEnv = (overrides) => {
    const env = readJson(envFile);
    const previous = applyEnv(env, overrides);
    writeFileSync(envFile, `${JSON.stringify(env, null, 2)}\n`, {
      mode: 0o600,
    });
    return previous;
  };
  const inherited = readJson(envFile).NODE_OPTIONS ?? "";
  const previous = saveEnv({
    NODE_OPTIONS: `${inherited} --import=${pathToFileURL(preload).href}`.trim(),
  });
  writeFileSync(
    stateFile,
    JSON.stringify({ origin: slack.origin, pid: process.pid }),
  );
  const stop = async () => {
    saveEnv(previous);
    rmSync(stateFile, { force: true });
    await slack.close();
    process.exit(0);
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  setTimeout(stop, Math.min(Number(values.seconds), 7200) * 1000);
  console.log(`Slack stand-in at ${slack.origin} (PID ${process.pid})`);
}
