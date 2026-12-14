/**
 * For the dev launchers: with member sign-in on, the front takes the
 * ingress's place, on the same port with the same routes, so every port a
 * browser, the verify harness or an agent uses stays the same.
 */

import { generateKeyPairSync } from "node:crypto";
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
 * With members on and no trust set yet (`OH_AUTH_PUBLIC_KEYS_0_*`), the agent
 * server trusts a key nobody holds: it then needs a credential and refuses
 * everyone, instead of serving anyone on loopback, until trust is set.
 */
export function agentServerTrustUntilSet(env = process.env) {
  if (!membersOn(env) || env.OH_AUTH_PUBLIC_KEYS_0_KID) return {};
  const { publicKey } = generateKeyPairSync("ec", { namedCurve: "P-384" });
  return {
    OH_AUTH_PUBLIC_KEYS_0_KID: "no-trust-yet",
    OH_AUTH_PUBLIC_KEYS_0_PUBLIC_KEY: publicKey.export({
      type: "spki",
      format: "pem",
    }),
    OH_AUTH_PUBLIC_KEYS_0_ISSUER: "none",
    OH_AUTH_PUBLIC_KEYS_0_AUDIENCE: "agent-server",
  };
}

/**
 * What the front gets on top of the launcher's environment: where the
 * members database lives and the settings key that keeps the signing key.
 * No shared key: people sign in, agents use keys made on the Members page.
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
