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
async function nativeRequest(method: "GET" | "POST" | "DELETE", body?: string) {
  return fetch(endpoint, {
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

export async function changeGitHub(
  registration: Registration,
  token: string | null,
) {
  const backend = getActiveBackend().backend;
  if (!isMemberHost(backend)) throw new Error("Member host required");
  // Pin the SDK to this origin for the whole operation, even if selection
  // changes while native storage is busy.
  const settings = new SettingsClient(
    getAgentServerClientOptions({ host: backend.host }),
  );
  const lookup = async () =>
    (await settings.listSecrets()).secrets.find((s) => s.name === githubSlot);
  if (token === null) {
    const removed = await nativeRequest("DELETE", JSON.stringify(registration));
    if (removed.status !== 204) throw new Error("Deletion not confirmed");
    // Revoke first, even if the agent service is unavailable.
    if ((await lookup())?.scope === GATE_SCOPE)
      await settings.deleteSecret(githubSlot);
    return;
  }
  const existing = await lookup();
  if (existing && (!registration.version || existing.scope !== GATE_SCOPE))
    throw new Error("Slot occupied");
  const response = await nativeRequest(
    "POST",
    JSON.stringify({ ...registration, token }),
  );
  if (!response.ok) throw new Error("Registration not confirmed");
  const { reference } = await response.json();
  if (typeof reference !== "string" || !isGateReference(githubSlot, reference))
    throw new Error("Invalid reference");
  await settings.upsertSecret({
    name: githubSlot,
    value: reference,
    description: existing?.description ?? registration.repository,
  });
  if ((await lookup())?.scope !== GATE_SCOPE)
    throw new Error("Protected scope not confirmed");
}
