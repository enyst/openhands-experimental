/**
 * For the dev launchers: with member sign-in on, the front takes the
 * ingress's place, on the same port with the same routes, so every port a
 * browser, the verify harness or an agent uses stays the same.
 */

import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { DEFAULT_BIND_HOST } from "../scripts/bind-host.mjs";

/** Member-mode pages sit behind the front, even when it listens on a LAN address. */
export function pagesHost(host, env = process.env) {
  return membersOn(env) ? DEFAULT_BIND_HOST : host;
}

const here = dirname(fileURLToPath(import.meta.url));

/** The script a launcher runs as its public entry point. */
export function entryScript(projectRoot, env = process.env) {
  return membersOn(env)
    ? join(here, "server.mjs")
    : join(projectRoot, "scripts", "ingress.mjs");
}

export function membersOn(env = process.env) {
  return env.OH_CANVAS_AUTH?.trim() === "members";
}

/**
 * What the front gets on top of the launcher's environment: where the
 * members database lives and the settings key that keeps the signing key.
 * No shared key: people sign in, agents use keys from the Keys page.
 * `secrets` is what the launcher took out of its own environment at start
 * (auth/secrets.mjs takeAuthSecrets): only the front gets it back.
 *
 * @param {{ stateDir?: string | null, secretKey?: string | null }} config
 * @param {Record<string, string>} [secrets]
 */
export function frontEnv(config, secrets = {}) {
  return {
    ...(config.stateDir ? { OH_CANVAS_AUTH_STATE_DIR: config.stateDir } : {}),
    ...(config.secretKey ? { OH_SECRET_KEY: config.secretKey } : {}),
    ...secrets,
  };
}
