/**
 * The agent-server, as a bridge uses it: over REST, through the front, with
 * the bridge's own agent key. So the roles, the write log and revoking the
 * key on the Members page apply to a bridge as to any other agent.
 */

const TIMEOUT_MS = 60_000;

/** The header that names the person a message is from (agents only). */
const ON_BEHALF_OF = "X-OpenHands-On-Behalf-Of";

export class AgentServerError extends Error {
  /** @param {number | null} status HTTP status; null when nothing answered */
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** The approvals and limits an ordinary chat starts with (agent-server-adapter.ts). */
function launchPolicies(settings) {
  const analyzers = {
    llm: "LLMSecurityAnalyzer",
    pattern: "PatternSecurityAnalyzer",
    policy_rail: "PolicyRailSecurityAnalyzer",
  };
  const analyzer = settings?.security_analyzer;
  const kind = analyzers[analyzer];
  let policy = { kind: "NeverConfirm" };
  if (settings?.confirmation_mode === true) {
    policy =
      analyzer === "llm"
        ? { kind: "ConfirmRisky", threshold: "HIGH", confirm_unknown: true }
        : { kind: "AlwaysConfirm" };
  }
  return {
    confirmation_policy: policy,
    ...(kind ? { security_analyzer: { kind } } : {}),
    ...(settings?.max_iterations
      ? { max_iterations: settings.max_iterations }
      : {}),
    ...(settings?.max_budget_per_run
      ? { max_budget_per_run: settings.max_budget_per_run }
      : {}),
  };
}

/**
 * @param {{ url: string, key: string, source: string, fetchImpl?: typeof fetch, signal?: AbortSignal }} options
 *   `source` tags the conversations this bridge starts.
 */
export function createAgentServerClient({
  url,
  key,
  source,
  fetchImpl = globalThis.fetch,
  signal,
}) {
  async function request(method, path, { body, headers } = {}) {
    let response;
    try {
      response = await fetchImpl(`${url}/api${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${key}`,
          // The front's proxy leaves a listener on a connection per request, and
          // steady polling would keep one connection open for days.
          Connection: "close",
          ...(body ? { "Content-Type": "application/json" } : {}),
          ...headers,
        },
        body: body && JSON.stringify(body),
        signal: AbortSignal.any([
          AbortSignal.timeout(TIMEOUT_MS),
          ...(signal ? [signal] : []),
        ]),
      });
      if (response.ok) return await response.json();
      await response.body?.cancel();
    } catch (error) {
      throw new AgentServerError(null, `${method} ${path}: ${error.message}`);
    }
    throw new AgentServerError(
      response.status,
      `${method} ${path}: ${response.status}`,
    );
  }

  const onBehalfOf = (author) => ({
    [ON_BEHALF_OF]: new URLSearchParams(author).toString(),
  });

  return {
    /** Start the conversation, unless it exists. */
    async start(conversationId, author) {
      const [profiles, settings, folders] = await Promise.all([
        request("GET", "/agent-profiles"),
        request("GET", "/settings"),
        request("GET", "/file/home"),
      ]);
      const root = folders.workspace_root ?? `${folders.home}/workspace`;
      // No `secrets`: whatever the agent says is read by a whole channel, so
      // it starts without the ones saved in Settings.
      await request("POST", "/conversations", {
        body: {
          conversation_id: conversationId,
          agent_profile_id: profiles.active_agent_profile_id,
          workspace: {
            kind: "LocalWorkspace",
            working_dir: `${root}/project/${conversationId.replaceAll("-", "")}`,
          },
          tags: { clientsource: source },
          autotitle: true,
          ...launchPolicies(settings.conversation_settings),
        },
        headers: onBehalfOf(author),
      });
    },

    /** Send a person's message and run. The same id is saved only once. */
    say: (conversationId, { id, text, author }) =>
      request("POST", `/conversations/${conversationId}/events`, {
        body: {
          role: "user",
          content: [{ type: "text", text }],
          run: true,
          message_id: id,
        },
        headers: onBehalfOf(author),
      }),

    status: async (conversationId) =>
      (await request("GET", `/conversations/${conversationId}`))
        .execution_status,

    /** The events after `cursor`, oldest first. */
    async eventsAfter(conversationId, cursor) {
      const events = [];
      let page = cursor;
      while (page) {
        const query = new URLSearchParams({ page_id: page, limit: "100" });
        const answer = await request(
          "GET",
          `/conversations/${conversationId}/events/search?${query}`,
        );
        // An id the log does not hold is answered from the start of the log;
        // that is never news.
        if (page === cursor && answer.items[0]?.id !== cursor) return [];
        events.push(...answer.items);
        page = answer.next_page_id;
      }
      return events.slice(1);
    },
  };
}
