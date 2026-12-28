// Published SettingsClient already carries the scope. A keep request is
// accepted only for an existing protected registration, under the store lock.
export const GATE_SCOPE = "gate:v1";
export const KEEP_REGISTRATION = "gate:v1:keep";

export function isGateReference(name: string, value: string): boolean {
  const match =
    /^gate:v1:(GITHUB_TOKEN|OPENAI_API_KEY|OH_HOST_[A-Z][A-Z0-9_]{0,31}):[A-Za-z0-9_-]{43}$/.exec(
      value,
    );
  return match?.[1] === name;
}

export function savedSecretMetadata(
  name: string,
  description?: string,
  value?: string,
) {
  const protectedEntry =
    value === KEEP_REGISTRATION || (value && isGateReference(name, value));
  return {
    name,
    description,
    ...(protectedEntry ? { scope: GATE_SCOPE } : {}),
  };
}
