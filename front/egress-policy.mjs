import { randomBytes } from "node:crypto";

import { validRepository } from "./github-reads.mjs";

import { hostSlot, matchesGrant } from "./host-grants.mjs";

const policies = new Map([
  [
    "GITHUB_TOKEN",
    {
      host: "api.github.com",
      method: "GET",
      path: "/user",
      route: "/github/user",
    },
  ],
  [
    "OPENAI_API_KEY",
    {
      host: "api.openai.com",
      method: "POST",
      path: "/v1/chat/completions",
      route: "/openai/v1/chat/completions",
    },
  ],
]);

const randomId = () => randomBytes(32).toString("base64url");
const valid = (value) =>
  typeof value === "string" && /^[A-Za-z0-9._~-]{12,512}$/.test(value);
const account = (name) => "canvas-egress-v1-" + name;

export function manage(
  store,
  action,
  name,
  value,
  repository,
  memberManaged = false,
  grant,
) {
  if (!store || (!policies.has(name) && !hostSlot(name)))
    throw Error("Unsupported gate credential");
  const key = account(name);
  if (action === "delete") {
    // The shared Secret Service adapter tolerates clear errors. Retire the
    // generation first and never report success until absence is confirmed.
    store.write(key, "null");
    if (store.read(key) !== "null") throw Error("Revocation failed");
    store.remove(key);
    if (store.read(key) !== null) throw Error("Deletion failed");
    return "Deleted";
  }
  if (action !== "set" || !valid(value)) throw Error("Invalid gate credential");
  if (
    repository !== undefined &&
    (name !== "GITHUB_TOKEN" || !validRepository(repository))
  )
    throw Error("Invalid repository");
  if (hostSlot(name) && (!memberManaged || grant?.name !== name))
    throw Error("Missing approved host");
  const reference = "gate:v1:" + name + ":" + randomId();
  const record = JSON.stringify({
    reference,
    value,
    repository,
    grant,
    version: memberManaged ? randomId() : undefined,
  });
  store.write(key, record);
  if (store.read(key) !== record) throw Error("Registration failed");
  return reference;
}

export const idle = 15 * 60_000;

export function registry(store, clock, repository, grants = []) {
  const leases = new Map();
  function current(reference) {
    const name = reference?.split(":")[2];
    const policy = policies.get(name);
    const grant = grants.find((item) => item.name === name);
    if (!policy && !grant) return;
    const record = JSON.parse(store.read(account(name)));
    if (record?.reference !== reference || !valid(record.value)) return;
    if (grant) {
      if (!matchesGrant(grant, record.grant)) return;
      return {
        name,
        value: record.value,
        policy: {
          host: grant.host,
          method: "GET",
          path: grant.path,
          route: grant.path,
          matchHost: true,
        },
      };
    }
    if (Object.hasOwn(record, "repository")) {
      if (
        name !== "GITHUB_TOKEN" ||
        !validRepository(repository) ||
        record.repository !== repository
      )
        return;
      return { name, repository, value: record.value };
    }
    return { name, policy, value: record.value };
  }
  function mint(reference) {
    if (!current(reference)) return;
    const now = clock();
    for (const [id, lease] of leases) if (lease.until <= now) leases.delete(id);
    if (leases.size >= 4096) leases.delete(leases.keys().next().value);
    const token = "ohs1_" + randomId();
    leases.set(token, { reference, until: now + idle });
    return token;
  }
  function resolve(token) {
    const lease = leases.get(token);
    if (!lease || lease.until <= clock()) return;
    const entry = current(lease.reference);
    if (!entry || lease.until <= clock()) return;
    return {
      ...entry,
      renew: () => {
        const now = clock();
        if (lease.until > now) lease.until = now + idle;
      },
    };
  }
  return { mint, resolve };
}
