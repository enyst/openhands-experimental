import { SettingsClient } from "@openhands/typescript-client/clients";
import { getAgentServerClientOptions } from "./agent-server-client-options";
import { getActiveBackend } from "./backend-registry/active-store";
import type { Backend } from "./backend-registry/types";
import { GATE_SCOPE, isGateReference } from "./protected-secret";

export const githubSlot = "GITHUB_TOKEN";
export const githubHeader = "Authorization: Bearer";
const endpoint = "/auth/protected-github";

export interface Registration {
  host: "api.github.com";
  repository: string;
  version: string | null;
}

const hostsEndpoint = "/auth/protected-hosts";
export class WriterRequired extends Error {}

export interface HostRegistration {
  name: string;
  host: string;
  path: string;
  version: string | null;
}

export function isMemberHost(backend: Backend) {
  return (
    backend.kind === "local" &&
    !backend.marsSessionId &&
    !backend.apiKey &&
    backend.host === window.location.origin &&
    window.isSecureContext
  );
}

// Only the trusted front sees the write-only field. No automatic retries,
// redirects, SDK request logging, query cache entries or error body display.
async function nativeRequest(
  method: "GET" | "POST" | "DELETE",
  body?: string,
  url = endpoint,
) {
  return fetch(url, {
    method,
    mode: "same-origin",
    credentials: "same-origin",
    redirect: "error",
    cache: "no-store",
    referrerPolicy: "no-referrer",
    headers: { "X-OH-Auth": "1", "Content-Type": "application/json" },
    body,
  });
}

export async function githubMetadata(): Promise<Registration | null> {
  const response = await nativeRequest("GET");
  // Only the front's missing opt-in route proves there is no owner.
  if (response.status === 404) return null;
  if (response.status === 403) throw new WriterRequired();
  if (
    !response.ok ||
    !response.headers.get("content-type")?.includes("application/json")
  )
    throw new Error("Unavailable");
  const { host, repository, version } = await response.json();
  if (
    host !== "api.github.com" ||
    typeof repository !== "string" ||
    (version !== null &&
      (typeof version !== "string" || !/^[\w-]{43}$/.test(version)))
  )
    throw new Error("Invalid metadata");
  return { host, repository, version };
}

export async function hostMetadata(): Promise<HostRegistration[]> {
  const response = await nativeRequest("GET", undefined, hostsEndpoint);
  if (response.status === 404) return [];
  if (response.status === 403) throw new WriterRequired();
  if (!response.ok) throw new Error("Unavailable");
  const { grants } = await response.json();
  if (!Array.isArray(grants) || !grants.length || grants.length > 8)
    throw new Error("Invalid grants");
  return grants.map(({ name, host, path, version }) => {
    if (
      typeof name !== "string" ||
      !/^OH_HOST_[A-Z][A-Z0-9_]{0,31}$/.test(name) ||
      typeof host !== "string" ||
      typeof path !== "string" ||
      (version !== null &&
        (typeof version !== "string" || !/^[\w-]{43}$/.test(version)))
    )
      throw new Error("Invalid grant");
    return { name, host, path, version };
  });
}

export async function changeRegistration(
  registration: Registration | HostRegistration,
  token: string | null,
) {
  const name = "name" in registration ? registration.name : githubSlot;
  const url = "name" in registration ? hostsEndpoint : endpoint;
  const backend = getActiveBackend().backend;
  if (!isMemberHost(backend)) throw new Error("Member host required");
  // Pin the SDK to this origin for the whole operation, even if selection
  // changes while native storage is busy.
  const settings = new SettingsClient(
    getAgentServerClientOptions({ host: backend.host }),
  );
  const lookup = async () =>
    (await settings.listSecrets()).secrets.find((s) => s.name === name);
  if (token === null) {
    const removed = await nativeRequest(
      "DELETE",
      JSON.stringify(registration),
      url,
    );
    if (removed.status !== 204) throw new Error("Deletion not confirmed");
    // Revoke first, even if the agent service is unavailable.
    if ((await lookup())?.scope === GATE_SCOPE)
      await settings.deleteSecret(name);
    return;
  }
  const existing = await lookup();
  if (existing && (!registration.version || existing.scope !== GATE_SCOPE))
    throw new Error("Slot occupied");
  const response = await nativeRequest(
    "POST",
    JSON.stringify({ ...registration, token }),
    url,
  );
  if (!response.ok) throw new Error("Registration not confirmed");
  const { reference } = await response.json();
  if (typeof reference !== "string" || !isGateReference(name, reference))
    throw new Error("Invalid reference");
  await settings.upsertSecret({
    name,
    value: reference,
    description:
      existing?.description ??
      ("repository" in registration
        ? registration.repository
        : registration.host),
  });
  if ((await lookup())?.scope !== GATE_SCOPE)
    throw new Error("Protected scope not confirmed");
}
