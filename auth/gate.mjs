/**
 * The member gates in front of the backends: a member's session cookie
 * becomes a short-lived agent-server token on forwarded requests and
 * sockets, writes and sockets must come from the page's own origin, and
 * open member sockets close when their session ends.
 *
 * No ownership here either: the gates compare a member's role with a route,
 * never a member with a resource.
 */

import { readCookie, withoutCookie } from "./cookies.mjs";

// Audit metadata only. The gate below still decides access independently.
// Never derive identity from a URL, a forwarded header or a provider response.
const readerScopes = new WeakMap();
export function readerAuditScope(req) {
  return readerScopes.get(req) ?? { scope: "reader" };
}
function noteReader(req, principal) {
  readerScopes.set(
    req,
    principal.isGuest
      ? { scope: "guest" }
      : {
          scope: principal.kind === "agent" ? "agent" : "member",
          memberId: principal.id,
        },
  );
}

const AGENT_SERVER_AUDIENCE = "agent-server";
// A cached token is reused while it has at least this long left.
const TOKEN_REUSE_MARGIN_MS = 60 * 1000;
export const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
// Open member sockets are checked against their session this often (and
// right after any change made through /auth).
const SOCKET_SWEEP_MS = 10 * 1000;
// The agent-server's workspace cookie outlives a sign-out; members never need
// it, because the host sends a fresh token with every workspace request.
const WORKSPACE_SESSION_PATH = "/api/auth/workspace-session";

/**
 * Take the agent-server's own credential carriers off a request's headers
 * and query: the agent-server acts only on the token this host adds, so a
 * shared key, wherever it leaked, opens nothing through here. A socket's
 * first frame passes untouched (the SDK repeats its key there); the
 * agent-server ignores a frame once the upgrade carried a token.
 */
function dropCallerCredentials(req) {
  delete req.headers.authorization;
  delete req.headers["x-session-api-key"];
  const url = String(req.url ?? "");
  const q = url.indexOf("?");
  if (q === -1) return;
  const params = new URLSearchParams(url.slice(q + 1));
  if (!params.has("session_api_key")) return;
  params.delete("session_api_key");
  const rest = params.toString();
  req.url = url.slice(0, q) + (rest ? `?${rest}` : "");
}

/** The path as the agent-server will route it (percent-decoded). */
function isWorkspaceSessionPath(url) {
  const raw = String(url ?? "").split("?")[0];
  try {
    return decodeURIComponent(raw) === WORKSPACE_SESSION_PATH;
  } catch {
    return false;
  }
}

/**
 * @param {object} options
 * @param {{ audiences: string[] }} options.config
 * @param {string} options.cookieName
 * @param {(req: import("node:http").IncomingMessage) => any} options.sessionFromCookie
 * @param {{ resolveSession: Function }} options.store
 * @param {(req: import("node:http").IncomingMessage) => string | null} options.presentedKey
 * @param {(member: any, sessionId?: string | null) => any} options.memberPrincipal
 * @param {(req: import("node:http").IncomingMessage, options?: object) => any} options.authorize
 * @param {(principal: any, audience: string) => { token: string, expiresAt: number }} options.mint
 * @param {(req: import("node:http").IncomingMessage) => boolean} options.isOwnOrigin
 * @param {(res: import("node:http").ServerResponse, status: number, body: unknown, headers?: object) => void} options.send
 * @param {{ record: Function }} options.writeLog
 */
export function createGates({
  config,
  store,
  cookieName,
  sessionFromCookie,
  presentedKey,
  memberPrincipal,
  authorize,
  mint,
  isOwnOrigin,
  send,
  writeLog,
}) {
  // Tokens minted for requests the host forwards, by session id or key.
  const forwardTokens = new Map();
  // Forwarded requests whose caller may only read (exit-filter.mjs).
  const readers = new WeakSet();

  function forwardTokenFor(principal, sessionId) {
    const t = Date.now();
    const cached = forwardTokens.get(sessionId);
    if (
      cached &&
      cached.role === principal.role &&
      cached.expiresAt - t > TOKEN_REUSE_MARGIN_MS
    ) {
      return cached.token;
    }
    for (const [id, entry] of forwardTokens) {
      if (entry.expiresAt - t <= TOKEN_REUSE_MARGIN_MS)
        forwardTokens.delete(id);
    }
    const { token, expiresAt } = mint(principal, AGENT_SERVER_AUDIENCE);
    forwardTokens.set(sessionId, { token, expiresAt, role: principal.role });
    return token;
  }

  /**
   * Prepare a request the host forwards to the agent-server. People sign in,
   * agents use keys: a member's session cookie, or an agent key (or a token
   * this host signed) that the caller brings, becomes a short-lived Bearer
   * token for the agent-server, and nothing else the caller sent as a
   * credential goes on. Both are checked on every request, so sign-out, a
   * disabled member, a changed role or a revoked key ends access at once.
   *
   * A request that changes something, and every socket, must come from this
   * host's own origin: the cookie alone would let a page on a sibling
   * subdomain act as the member. A read that names another origin is refused
   * too, since the agent-server allows credentialed cross-origin reads;
   * navigations and same-origin GETs send no Origin and pass. The session
   * cookie itself never reaches the backend.
   *
   * Returns null when the request carries nothing (the agent-server answers
   * it); otherwise the principal, the method and whether it was refused
   * (`origin`, or `credential` for a key or token that is not valid, or a
   * socket with none, whose first frame this host cannot check).
   */
  function prepareAgentServerRequest(req, { upgrade }) {
    const method = (req.method ?? "GET").toUpperCase();
    const changes = upgrade || !SAFE_METHODS.has(method);
    const bringsCredential = Boolean(
      req.headers.authorization || req.headers["x-session-api-key"],
    );
    const agent = bringsCredential
      ? authorize(req, { audience: AGENT_SERVER_AUDIENCE, cookie: false })
      : null;
    // The secret a socket is checked against later: the key, or the cookie.
    const secret =
      agent?.kind === "agent"
        ? presentedKey(req)
        : bringsCredential
          ? null
          : readCookie(req, cookieName);
    dropCallerCredentials(req);
    const resolved = bringsCredential ? null : sessionFromCookie(req);
    const cookie = withoutCookie(req.headers.cookie, cookieName);
    if (cookie === undefined) delete req.headers.cookie;
    else req.headers.cookie = cookie;
    if (bringsCredential || (!resolved && upgrade)) {
      if (!agent || !config.audiences.includes(AGENT_SERVER_AUDIENCE)) {
        return { principal: null, method, changes, refused: "credential" };
      }
      // Agents are not browsers: no Origin rule for a key.
      const cacheId = agent.sessionId ?? agent.subject;
      req.headers.authorization = `Bearer ${forwardTokenFor(agent, cacheId)}`;
      if (agent.role !== "write") {
        readers.add(req);
        noteReader(req, agent);
      }
      return { principal: agent, method, changes, refused: false, secret };
    }
    if (!resolved) return null;
    const principal = memberPrincipal(resolved.member, resolved.session.id);
    const namesOrigin = req.headers.origin !== undefined;
    if ((changes || namesOrigin) && !isOwnOrigin(req)) {
      return { principal, method, changes, refused: "origin" };
    }
    if (!config.audiences.includes(AGENT_SERVER_AUDIENCE)) return null;
    req.headers.authorization = `Bearer ${forwardTokenFor(principal, resolved.session.id)}`;
    if (principal.role !== "write") {
      readers.add(req);
      noteReader(req, principal);
    }
    return { principal, method, changes, refused: false, secret };
  }

  // Sockets the host let through, with the session or key that opened them.
  const memberSockets = new Set();

  /** Close every socket whose session ended, key was revoked or role changed. */
  function sweepMemberSockets() {
    for (const entry of memberSockets) {
      // A check, not use: an idle open socket must not keep its session alive.
      const role = store.resolveSession(entry.secret, { touch: false })?.member
        .role;
      if (role !== entry.role) {
        memberSockets.delete(entry);
        entry.socket.destroy();
      }
    }
  }
  const socketSweep = setInterval(sweepMemberSockets, SOCKET_SWEEP_MS);
  socketSweep.unref?.();

  /**
   * In front of every request forwarded to the agent-server (not pages). Returns true when it answered (refused) the request;
   * otherwise the request carries the member's token and the proxy
   * forwards it.
   */
  function gateAgentServer(req, res) {
    const outcome = prepareAgentServerRequest(req, { upgrade: false });
    if (!outcome) return false;
    const route = String(req.url ?? "").split("?")[0];
    if (outcome.refused === "credential") {
      send(res, 401, {
        error: {
          code: "unauthenticated",
          message:
            "This key or token is not valid here. Agents use keys a write member makes on the Members page.",
        },
      });
      return true;
    }
    if (!outcome.refused) {
      // No workspace cookie for a member: it would outlive their session.
      // Their workspace requests carry a fresh token instead.
      if (isWorkspaceSessionPath(req.url)) {
        send(res, 204, null);
        return true;
      }
      // The agent-server logs its own writes, with the member's name from
      // the token; the front logs only what it refuses.
      return false;
    }
    writeLog.record(outcome.principal, "agent_server.refused", {
      method: outcome.method,
      route,
      reason: "origin",
    });
    send(res, 403, {
      error: {
        code: "forbidden",
        message: "This request must come from the OpenHands page itself.",
      },
    });
    return true;
  }

  // Raw proxy and checked relay are selected at upgrade. Reconnect readers
  // when this host changes modes, including readers using host-signed tokens.
  const readerSockets = new Set();

  /** The same for a WebSocket upgrade; true when it refused the socket. */
  function gateAgentServerUpgrade(req, socket) {
    const outcome = prepareAgentServerRequest(req, { upgrade: true });
    if (!outcome) return false;
    if (outcome.refused === "credential") {
      socket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
      return true;
    }
    if (!outcome.refused) {
      if (readers.has(req)) {
        readerSockets.add(socket);
        socket.once("close", () => readerSockets.delete(socket));
      }
      // A host-signed token the caller brought ends at its own expiry.
      if (!outcome.secret) return false;
      const entry = {
        socket,
        secret: outcome.secret,
        role: outcome.principal.role,
      };
      memberSockets.add(entry);
      socket.once("close", () => memberSockets.delete(entry));
      return false;
    }
    writeLog.record(outcome.principal, "agent_server.refused", {
      method: "WEBSOCKET",
      route: String(req.url ?? "").split("?")[0],
      reason: "origin",
    });
    socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
    return true;
  }

  return {
    gateAgentServer,
    gateAgentServerUpgrade,
    /** Whether a request the gates let through comes from someone who may only read. */
    readsOnly: (req) => readers.has(req),
    closeReaderSockets() {
      for (const socket of readerSockets) socket.destroy();
    },
    sweepMemberSockets,
    dispose() {
      clearInterval(socketSweep);
    },
  };
}
