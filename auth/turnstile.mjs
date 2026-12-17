export const TURNSTILE_SECRET = "canvas-auth-turnstile-secret";

/** The public site key opts this front into mandatory Guest verification. */
export function guestVerifier({ keyring, fetchImpl, publicOrigin }) {
  const hostname = new URL(publicOrigin).hostname;
  let secret;
  try {
    secret = keyring?.read(TURNSTILE_SECRET)?.trim();
  } catch {
    // A locked keyring must not stop the rest of the front.
  }

  return async (token) => {
    if (!secret) return "unavailable";
    if (
      typeof token !== "string" ||
      !token ||
      token.length > 2048 ||
      token.trim() !== token
    )
      return "rejected";
    try {
      const response = await fetchImpl(
        "https://challenges.cloudflare.com/turnstile/v0/siteverify",
        {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(3000),
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ secret, response: token }),
        },
      );
      if (!response.ok) return "unavailable";
      const result = await response.json();
      return result?.success === true &&
        result.hostname === hostname &&
        result.action === "guest"
        ? "verified"
        : "rejected";
    } catch {
      return "unavailable";
    }
  };
}
