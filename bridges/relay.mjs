/**
 * The part every bridge shares: hand people's messages to a conversation, in
 * order, and bring the agent's replies back.
 *
 * Work is per lane: a lane is one place people talk (a channel thread, a
 * direct message) and has one conversation. Lanes do not wait for each other;
 * within a lane one thing happens at a time. What fails is tried again with
 * growing pauses, and what cannot succeed is said in the app.
 *
 * An app gives the relay two functions that throw DeliveryError:
 *   read(event, { known, first })  the person's message as { text, author },
 *                                  or null when it is not for the agent
 *   send({ lane, text })
 * and split(text), which cuts a reply into messages the app takes.
 */

const TICK_MS = 1_000;
/** Then the person is asked to send it again. A reply is never given up. */
const MAX_ATTEMPTS = 10;
/** How long a message waits before we ask again whether a step was approved. */
const HOLD_MS = 5_000;
const backoff = (attempts) => Math.min(1_000 * 2 ** attempts, 5 * 60 * 1000);

/** With no run and no reply for this long after a message, none will come. */
const NO_REPLY_MS = 60_000;
/** Statuses in which a reply can still come. */
const OPEN_STATUSES = new Set([
  "running",
  "paused",
  "waiting_for_confirmation",
]);

/**
 * Why a call to the app failed:
 *   retry    it did not happen; try again (after `afterMs`, when given)
 *   unknown  it may have happened: never send that again
 *   refused  the app will not do it
 *   auth     the app no longer takes this bridge's token
 */
export class DeliveryError extends Error {
  constructor(kind, message, afterMs = null) {
    super(message);
    this.kind = kind;
    this.afterMs = afterMs;
  }
}

const textOf = (content) =>
  (content ?? [])
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("\n")
    .trim();

/** What an event says to people in the app, or "". */
function spokenText(event, next) {
  if (event.source !== "agent") return "";
  if (event.kind === "MessageEvent") {
    // An agent that fails can say so in its own words first; those carry the
    // raw error, and the notice below stands for it.
    if (next?.kind === "ConversationErrorEvent") return "";
    return textOf(event.llm_message?.content);
  }
  if (event.kind !== "ActionEvent") return "";
  if (event.tool_name === "finish")
    return event.action?.message?.trim() || textOf(event.thought);
  if (event.tool_name === "ask_user") {
    const options = (event.action?.options ?? []).map(
      (option, index) =>
        `${index + 1}. **${option.label}**: ${option.consequence}`,
    );
    return [event.action?.question, ...options].join("\n");
  }
  return "";
}

/**
 * @param {object} options
 * @param {ReturnType<typeof import("./queue.mjs").openQueue>} options.queue
 * @param {{ read: Function, send: Function, split: (text: string) => string[] }} options.app
 * @param {ReturnType<typeof import("./agent-server.mjs").createAgentServerClient>} options.agentServer
 * @param {(conversationId: string) => string} options.linkTo
 * @param {(text: string) => Promise<boolean>} options.mayLeave Asked before a reply goes to the app
 * @param {() => boolean} options.isPaused New messages wait while this holds
 * @param {(problem: "agent_key" | "app_token") => void} options.onProblem
 *   The relay has stopped itself: a credential no longer works
 * @param {(m: string) => void} [options.log]
 * @param {() => number} [options.now]
 */
export function createRelay({
  queue,
  app,
  agentServer,
  linkTo,
  mayLeave,
  isPaused,
  onProblem,
  log = () => {},
  now = Date.now,
}) {
  /** What runs now, by lane (and `out:` + lane for its deliveries). */
  const running = new Map();
  let stopped = false;

  function halt(problem) {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    onProblem(problem);
  }

  /** True when a credential was refused, which stops the whole relay. */
  function refusedCredential(error) {
    if (error.status === 401 || error.status === 403) halt("agent_key");
    else if (error.kind === "auth") halt("app_token");
    else return false;
    return true;
  }

  const approvalNotice = (lane) =>
    `The agent needs someone to approve its next step in OpenHands: ${linkTo(lane.conversation_id)}`;

  /**
   * To the agent-server, a message sent while a step waits for approval
   * approves the step, whatever it says. So the message waits too.
   */
  async function heldForApproval(row, lane) {
    if (
      !lane?.cursor ||
      (await agentServer.status(lane.conversation_id)) !==
        "waiting_for_confirmation"
    )
      return false;
    if (stopped) return true;
    queue.delayMessage(row.id, HOLD_MS, false);
    // While a reply is due, readReplies says so.
    if (!lane.awaiting && !lane.noticed)
      queue.advance(row.lane, { ...lane, noticed: true }, [
        approvalNotice(lane),
      ]);
    return true;
  }

  async function deliverMessage(row) {
    let lane = queue.getLane(row.lane);
    try {
      if (await heldForApproval(row, lane)) return;
      const message = await app.read(row.event, {
        known: Boolean(lane),
        first: !lane?.cursor,
      });
      if (stopped) return;
      if (!message) {
        queue.finishMessage(row.id);
        return;
      }
      lane ??= queue.openLane(row.lane);
      if (!lane.cursor)
        await agentServer.start(lane.conversation_id, message.author);
      // Again: reading can take the app a while.
      if (await heldForApproval(row, lane)) return;
      if (stopped) return;
      await agentServer.say(lane.conversation_id, { id: row.id, ...message });
      if (!stopped) queue.messageSent(row);
    } catch (error) {
      if (stopped || refusedCredential(error)) return;
      log(`message ${row.id}: ${error.message}`);
      // The conversation was deleted or archived: go on in a new one.
      if (lane?.cursor && (error.status === 404 || error.status === 410))
        queue.openLane(row.lane);
      const hopeless = error.status === 400 || error.status === 422;
      if (!hopeless && row.attempts + 1 < MAX_ATTEMPTS) {
        queue.delayMessage(
          row.id,
          error.afterMs ?? backoff(row.attempts),
          true,
        );
        return;
      }
      queue.finishMessage(row.id);
      queue.enqueue(
        row.lane,
        "OpenHands could not take this message. Please send it again later.",
      );
    }
  }

  async function readReplies(lane) {
    let status;
    let events;
    try {
      // Status first: whatever a finished run said is in the events then.
      status = await agentServer.status(lane.conversation_id);
      events = await agentServer.eventsAfter(lane.conversation_id, lane.cursor);
    } catch (error) {
      if (stopped || refusedCredential(error)) return;
      if (error.status === 404 || error.status === 410)
        queue.advance(lane.lane, { ...lane, awaiting: null }, []);
      else log(`reading replies: ${error.message}`);
      return;
    }
    if (stopped) return;
    const failed = `The agent stopped without an answer. See why in OpenHands: ${linkTo(lane.conversation_id)}`;
    const texts = [];
    let { replied, noticed } = lane;
    // Whether the agent is answering the app, or someone who writes in
    // OpenHands: that stays there. (The agent-server's own notes to the agent
    // are user messages too, but have no author.)
    let ours = true;
    events.forEach((event, index) => {
      if (event.kind === "MessageEvent" && event.source === "user") {
        if (queue.has(event.id)) ours = true;
        else if (event.author || event.sender) ours = false;
      }
      if (!ours) return;
      // Only what follows the last message answers it.
      if (event.id === lane.awaiting) replied = false;
      const failure = event.kind === "ConversationErrorEvent";
      const text = failure ? failed : spokenText(event, events[index + 1]);
      if (!text) return;
      replied = true;
      // An agent can end its turn by repeating its last message.
      if (text !== texts.at(-1)) texts.push(text);
    });
    // Each new step that waits is said once.
    if (events.some((event) => event.kind === "ActionEvent")) noticed = false;
    if (ours && status === "waiting_for_confirmation" && !noticed) {
      noticed = true;
      texts.push(approvalNotice(lane));
    }
    let { awaiting } = lane;
    if (!ours) {
      awaiting = null;
      if (!replied)
        texts.push(
          `Someone went on with this in OpenHands, so the answer is there: ${linkTo(lane.conversation_id)}`,
        );
    } else if (
      !OPEN_STATUSES.has(status) &&
      (replied || now() - lane.active_at > NO_REPLY_MS)
    ) {
      awaiting = null;
      if (!replied) texts.push(failed);
    }
    if (!events.length && !texts.length && awaiting) return;
    const checked = await Promise.all(
      texts.map(async (text) =>
        (await mayLeave(text))
          ? text
          : `This answer was held back because it may carry a secret. A write member can see it in OpenHands: ${linkTo(lane.conversation_id)}`,
      ),
    );
    if (stopped) return;
    queue.advance(
      lane.lane,
      {
        awaiting,
        cursor: events.at(-1)?.id ?? lane.cursor,
        replied,
        noticed,
        active_at: events.length ? now() : lane.active_at,
      },
      checked.flatMap(app.split),
    );
  }

  async function deliverReply(row) {
    queue.markSending(row.seq);
    try {
      await app.send(row);
      if (!stopped) queue.dropReply(row.seq);
    } catch (error) {
      if (stopped) return;
      if (error.kind === "auth" || error.kind === "retry") {
        queue.delayReply(row.seq, error.afterMs ?? backoff(row.attempts));
      } else {
        log(`a reply was not delivered (${error.kind}): ${error.message}`);
        queue.dropReply(row.seq);
      }
      refusedCredential(error);
    }
  }

  /** Ask less often the longer a lane has been quiet: every 1 to 30 s. */
  const askedAt = new Map();
  function isDue(lane) {
    const quiet = (now() - lane.active_at) / 20;
    const pause = Math.min(Math.max(quiet, TICK_MS), 30_000);
    if (now() - (askedAt.get(lane.lane) ?? 0) < pause) return false;
    askedAt.set(lane.lane, now());
    return true;
  }

  function run(key, work) {
    if (stopped || running.has(key)) return;
    running.set(
      key,
      work()
        .catch((error) => log(`unexpected error: ${error?.stack ?? error}`))
        .finally(() => {
          running.delete(key);
          tick();
        }),
    );
  }

  function tick() {
    if (stopped) return;
    if (!isPaused())
      for (const row of queue.waitingMessages())
        run(row.lane, () => deliverMessage(row));
    for (const lane of queue.lanesAwaiting())
      if (!running.has(lane.lane) && isDue(lane))
        run(lane.lane, () => readReplies(lane));
    for (const row of queue.waitingReplies())
      run(`out:${row.lane}`, () => deliverReply(row));
  }

  const unsettled = queue.dropUnsettledSends();
  if (unsettled)
    log(`${unsettled} replies may not have arrived; they are not sent again.`);
  const timer = setInterval(tick, TICK_MS);
  timer.unref?.();
  tick();

  return {
    /** Look for work now, after a message was stored or a pause ended. */
    wake: tick,
    /** Resolves when nothing touches the queue any more. */
    async stop() {
      stopped = true;
      clearInterval(timer);
      await Promise.all(running.values());
    },
  };
}
