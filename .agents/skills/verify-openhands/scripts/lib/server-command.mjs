// launch --server-command JSON, --server-dir DIR and repeated --server-env
// NAME=VALUE: another implementation of the agent-server API, started by the
// launcher in place of uvx (scripts/dev-safe.mjs OH_AGENT_SERVER_COMMAND),
// plus the variables that server needs, such as its toolchain's settings,
// which PASS_ENV does not carry. The result is saved with the run, so restart
// keeps it.

import { resolve } from "node:path";

// The run sets these itself; OH_ variables change the stack, not the server.
const RESERVED = new Set([
  "HOME",
  "UV_CACHE_DIR",
  "UV_PYTHON_INSTALL_DIR",
  "TMUX_TMPDIR",
]);

/**
 * @param {Record<string, string | string[] | boolean | undefined>} flags
 * @returns {Record<string, string>} launcher environment additions
 * @throws {Error} with a message for the person running the command
 */
export function serverCommandEnv(flags) {
  const out = {};
  const command = flags["server-command"];
  const dir = flags["server-dir"];
  const extra = flags["server-env"];
  if (command === undefined) {
    if (dir !== undefined || extra !== undefined)
      throw new Error(
        "--server-dir and --server-env go with --server-command.",
      );
    return out;
  }
  let parsed;
  try {
    parsed = typeof command === "string" ? JSON.parse(command) : undefined;
  } catch {
    parsed = undefined;
  }
  if (
    !Array.isArray(parsed) ||
    parsed.length === 0 ||
    !parsed.every((part) => typeof part === "string" && part !== "")
  )
    throw new Error(
      `--server-command must be a JSON array of non-empty strings, such as '["mix","actor_box.serve"]'; got: ${command}`,
    );
  out.OH_AGENT_SERVER_COMMAND = command;
  if (dir !== undefined) {
    if (typeof dir !== "string")
      throw new Error("--server-dir needs a directory.");
    out.OH_AGENT_SERVER_COMMAND_DIR = resolve(dir);
  }
  for (const pair of [].concat(extra ?? [])) {
    const eq = typeof pair === "string" ? pair.indexOf("=") : -1;
    const name = eq > 0 ? pair.slice(0, eq) : "";
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name))
      throw new Error(`--server-env needs NAME=VALUE, got: ${pair}`);
    if (RESERVED.has(name) || name.startsWith("OH_"))
      throw new Error(
        `--server-env cannot set ${name}: the run sets it, or it changes the stack instead of the server.`,
      );
    out[name] = pair.slice(eq + 1);
  }
  return out;
}
