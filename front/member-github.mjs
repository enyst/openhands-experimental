// The auth router calls this only for a human writer. Keep native adapter
// failures (which may include tool diagnostics) out of the HTTP error logger.
import { manage } from "./egress-policy.mjs";
import { validRepository } from "./github-reads.mjs";

const name = "GITHUB_TOKEN";
const host = "api.github.com";

export function memberGitHub(store, repository, method, input) {
  if (!validRepository(repository)) return { status: 404 };
  if (store?.kind !== "keychain") return { status: 503 };
  try {
    const raw = store.read("canvas-egress-v1-" + name);
    const record = raw === null ? null : JSON.parse(raw);
    // A CLI registration, a different repository or an incomplete deletion
    // requires operator action. Never adopt or overwrite it from this form.
    if (
      raw !== null &&
      (record?.repository !== repository ||
        typeof record.version !== "string" ||
        !/^[\w-]{43}$/.test(record.version))
    )
      return { status: 409 };
    const version = record?.version ?? null;
    if (method === "GET")
      return { status: 200, body: { host, repository, version } };
    if (!["POST", "DELETE"].includes(method)) return { status: 405 };
    if (
      input?.repository !== repository ||
      input.host !== host ||
      input.version !== version
    )
      return { status: 409 };
    if (method === "DELETE") {
      if (!version) return { status: 409 };
      manage(store, "delete", name);
      return { status: 204 };
    }
    if (
      typeof input.token !== "string" ||
      !/^[A-Za-z0-9._~-]{12,512}$/.test(input.token)
    )
      return { status: 400 };
    // The write returns only the new stand-in reference for the Settings SDK.
    const reference = manage(store, "set", name, input.token, repository, true);
    return { status: 200, body: { reference } };
  } catch {
    return { status: 503 };
  }
}
