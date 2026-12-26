# The front

`front/server.mjs` is the one process people reach, always: there is no
shared session key and no way around it. People sign in (on loopback also
through the launcher's one-time link, `GET /auth/local`), agents use keys. It
is a front door, in the sense smolpaws uses for
its bridges: a standalone process that owns who you are, talks to the
agent-server only over its REST and socket API, and keeps no state about
conversations, beyond which chat thread belongs to which one.

## What it owns

- `/auth/*`: sign-in, invites, guest, the members API, tokens, JWKS
  (`auth/index.mjs`).
- The page guard: a navigation without a session goes to sign-in.
- The gates (`auth/gate.mjs`): a member's session cookie becomes a 15-minute
  agent-server token on `/api` requests and sockets, the exact-Origin rule on
  writes and sockets, and the member socket sweep. `/api/automation/*`
  answers 404: automation is not running behind the front.
- The members database, sessions, signing key and provider secrets. No other
  process reads them.
- The bridges (`bridges/`): people talk to OpenHands from the apps a write
  member connects on Settings > Connections, Slack so far. A bridge runs in
  this process but comes in through the gate like any other agent, over REST
  with its own key, so its role, the write log and revoking it on the Members
  page all apply. It keeps its queue in `bridges/<app>.sqlite` in the state
  folder and its tokens in the OS keyring.
- The exit filter (`auth/exit-filter.mjs`): what goes back to someone who
  may only read passes a decision-model check first (sockets are relayed so
  each event can be checked). Writers skip it. A secret verdict withholds
  the response or event batch. When the optional model cannot answer, relay
  the already authorized response or events unchanged. Preserve the server's
  masking, the front's gate, size limits and token-delta suppression.

## What it does not own

- Pages. Static files, `index.html` injection and the SPA fallback stay in the
  upstream `scripts/static-server.mjs` (or the dev server), unchanged. The
  front forwards to it with `--default`.
- Conversations, events, files and the roles of routes. Those are the
  agent-server's, which stays a thin REST interface over the SDK.
- Upstream files in `scripts/`. Import their helpers (`proxy-utils.mjs`,
  `bind-host.mjs`) rather than adding hooks to them, so they merge cleanly
  from upstream. The dev launchers start the front through `front/launch.mjs`
  (agent-server trust, the one-time link, the secret hand-off). No page
  carries a key.
- The write log of agent-server writes. The agent-server keeps it
  (`auth_log.jsonl` in its state folder, `OH_PERSISTENCE_DIR`), with the
  member's name from the token; the front's `audit.jsonl` holds sign-ins,
  member and invite changes and refusals.

## Layout

| Folder                | Role                                               |
| --------------------- | -------------------------------------------------- |
| `front/`              | the process: routing, listening, start-up          |
| `auth/`               | library: sign-in, members, tokens, gates           |
| `bridges/`            | library: chat apps, their queue and message relay  |
| `automation/` (later) | library: the automation queue the front will serve |

## Rules

- Behind the front, the agent-server and the pages listen on loopback only.
  A route that reaches the agent-server without passing the front gives
  members a 401 and gives nobody else anything they should have.
- Before each protected request or WebSocket upgrade, the front checks an
  unauthenticated API request on a dedicated HTTP/1.1 keep-alive connection.
  Agent Server must keep that connection open for the forward.
- Only the `/api` upstream gets a member's token. Other routes get the
  request with the session cookie taken off and nothing added.
- With members on, the DigitalOcean web bridge and the Docker image are not
  supported. That is a deliberate cut: our deployment runs one local backend.
