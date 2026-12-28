// Only trusted launch configuration selects destinations. Keep the grammar
// small enough to render literally in the guest proxy configuration too.
export const hostSlot = (name) =>
  typeof name === "string" && /^OH_HOST_[A-Z][A-Z0-9_]{0,31}$/.test(name);

function validHost(host) {
  if (
    typeof host !== "string" ||
    host.length > 253 ||
    ["api.github.com", "api.openai.com"].includes(host)
  )
    return false;
  const parts = host.split(".");
  return (
    parts.length >= 2 &&
    /^[a-z]{2,63}$/.test(parts.at(-1)) &&
    parts.every((part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part))
  );
}

export function hostGrants(raw) {
  if (raw === undefined) return [];
  try {
    const routes = JSON.parse(raw);
    if (!Array.isArray(routes) || !routes.length || routes.length > 8)
      throw Error();
    const names = new Set(),
      hosts = new Set();
    return routes.map((route) => {
      const { name, host, path } = route;
      if (
        Object.keys(route).length !== 3 ||
        !hostSlot(name) ||
        !validHost(host) ||
        typeof path !== "string" ||
        path.length > 256 ||
        ["/mint", "/github/user", "/openai/v1/chat/completions"].includes(
          path,
        ) ||
        !/^(?:\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*)+$/.test(path) ||
        names.has(name) ||
        hosts.has(host)
      )
        throw Error();
      names.add(name);
      hosts.add(host);
      return { name, host, path };
    });
  } catch {
    throw Error("Invalid protected host configuration");
  }
}

export function matchesGrant(grant, other) {
  return (
    !!grant &&
    grant.name === other?.name &&
    grant.host === other.host &&
    grant.path === other.path
  );
}
