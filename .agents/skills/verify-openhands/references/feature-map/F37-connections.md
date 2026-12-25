# F37 — Connections

Settings → Connections lists the chat apps where people can talk to OpenHands,
Slack so far. A write member connects it with the Slack app's two tokens,
decides who can use it, pauses it and disconnects it. The front runs the
bridge: a mention in a channel thread, or a direct message, gets its own
conversation, and the agent's replies go back to the same place. The bridge is
an agent on the Members page with a key of its own. Its tokens are only in the
host's keyring. Read members see what is connected. The page and its entries
exist only when the host has member sign-in and someone is signed in.

Source: `src/routes/connections-settings.tsx`, `src/components/features/settings/connections-settings/`, `bridges/`.

## Sub-features

- `F37.connect`: **Connect** (`open-slack`) opens the form (`connect-slack-form`): **Open Slack** (in `create-slack-app`) links to Slack's page for a new app with its scopes, events and Socket Mode filled in; Bot token, App token, and who can use it (only the people listed, by default; the button stays disabled until someone is named). What Slack or the host refuses shows in place (`connect-slack-error`): a wrong token, a missing scope, a name nobody or more than one person has, a guest named by anything but their member ID. Connected, the row (`slack-status`) reads `Connected to <workspace>`, and Members lists `Slack bridge` as an agent with Write.
- `F37.ask`: a mention starts a conversation titled as usual, with the active agent profile, the saved approval settings and limits, a folder of its own, and none of the saved secrets. The bot reacts with 👀 and answers in the thread. Later messages in that thread need no mention. Each prompt shows its Slack sender's name with `(Slack)` after it, and `auth_log.jsonl` has the bridge as caller and the person in `on_behalf_of`. A direct message is one running conversation, threads in it included; answers land in the direct message itself, not in the thread.
- `F37.context`: asked in the middle of a thread, the agent first gets what was said there before by people who may ask it. What others said is left out, with a count. When Slack is busy the message waits; when the thread cannot be read, the agent is told so.
- `F37.people`: someone not allowed gets a note only they see and reaches no agent. **Save** (`save-people`) changes the list or allows everyone in the workspace; guests and people from other workspaces stay out unless listed.
- `F37.approval`: when a step waits for approval, the thread gets a link to the conversation. Nothing said in Slack approves it: messages wait until someone decides in OpenHands, then go on.
- `F37.private`: what a member writes in the conversation in OpenHands, and the agent's answer to it, stay there. If Slack was still waiting for an answer, the thread gets a link instead.
- `F37.reader-check`: with the reader check on (F33.reader-exit-filter), a reply that it holds is replaced by a note with a link.
- `F37.pause`: **Pause** (`pause-slack`) keeps new messages on the host, across a restart too; **Resume** hands them over.
- `F37.stopped`: with its agent disabled on Members, the row says that the key was revoked, and only Disconnect is offered. The same goes for tokens Slack no longer takes.
- `F37.disconnect`: **Disconnect** (`disconnect-slack`) asks first, then removes the tokens from the keyring, disables the agent and deletes the queue. While the keyring does not confirm that the tokens are gone, the row stays and Disconnect can be tried again. Conversations stay.
- `F37.read-view`: read members and Guest see the row and its status, no buttons; the host sends them no people list and refuses changes (`403`).

## How to get to it (user POV)

- Settings nav **Connections** (`sidebar-settings-/settings/connections`, between Secrets and Members), or the command menu (`Control+k`, type `connections`), both only when signed in as a member.
- Direct URL `/settings/connections`.
- In Slack, by mentioning the app or writing to it.

## Driving it with control-openhands

Preconditions:

- F33's preconditions, with its stand-in and agent-server trust step. Before the last `control-openhands restart`, start the Slack stand-in: `SL=.agents/skills/verify-openhands/scripts/fixtures/slack-standin.mjs`, `node "$SL" --run "$OH_VERIFY_RUN" &`. It speaks for Slack only; the bridge, keyring, queue and agent-server are real.
- `control-openhands llm preset deepseek`, signed in as `qa-writer`.
- `say` below is `node "$SL" say --run "$OH_VERIFY_RUN"`, which prints the message's `ts`; `posts` is `node "$SL" posts --run "$OH_VERIFY_RUN"`.

- **Connect (`F37.connect`).** `control-openhands browser goto /settings/connections`, `control-openhands browser click 'testid=open-slack'`; fill `testid=slack-bot-token` with `xoxb-stand-in`, `testid=slack-app-token` with `xapp-stand-in` and `testid=who-names` with `dana, nobody`, click `testid=connect-slack-submit`: `browser text 'testid=connect-slack-error'` is `Nobody in this workspace is called nobody.`. With `dana` alone it connects: `browser text 'testid=slack-status'` is `Connected to QA Workshop`. `grep -r xoxb-stand-in "$OH_VERIFY_RUN"` finds nothing.
- **Ask (`F37.ask`).** `say "<@UBOT> Create hello.txt containing hi, then tell me its size in one sentence."`: within a minute `posts` has the answer with that `ts` as `thread_ts`, and an `eyes` reaction. `say --thread <ts> "what does it contain?"` is answered in the same thread, and `api GET /api/conversations/search` still has one conversation. Open it: both prompts carry `dana (Slack)`. `tail "$OH_VERIFY_RUN/private/auth_log.jsonl"` shows `"name":"Slack bridge"` with `"on_behalf_of":{"id":"slack:UDANA","name":"dana (Slack)"}`. `say --channel D1 "Say pong."` is answered with no `thread_ts`, and so is `say --channel D1 --thread <ts> "What did you just say?"`, in the same conversation.
- **Context (`F37.context`).** With `dana` alone allowed: `say --channel C4 "The code word is walnut."` and `say --as UROSA --channel C4 --thread <ts> "The number is 42."` get no answer. `say --channel C4 --thread <ts> "<@UBOT> What are the code word and the number? Say unknown for what you were not told."` is answered with walnut, and not with 42.
- **People (`F37.people`).** `say --as UROSA "<@UBOT> hi"`: `posts` ends with an `ephemeral_to` `UROSA` that starts `You can't talk to OpenHands here yet.`, and no conversation starts. On the page, `testid=who-everyone`, `testid=save-people`: rosa is answered, `--as UGUEST` is not.
- **Approval (`F37.approval`).** `api PATCH /api/settings --write --data '{"conversation_settings_diff":{"confirmation_mode":true,"security_analyzer":null}}'`; `say --channel C3 "<@UBOT> Run exactly: touch /tmp/slack-approval-check. Then say done."`: the thread gets `The agent needs someone to approve its next step in OpenHands: <link>`. `say --channel C3 --thread <ts> "no, do not run that! Reply only with okay."`: after 10 s the file does not exist, the conversation is still `waiting_for_confirmation` and nothing new was posted. Open the link and `browser click 'role=button[name="Reject action"]'`: the thread gets `okay`, and the file still does not exist. Set `confirmation_mode` back to `false` and the analyzer to `llm`.
- **Private (`F37.private`).** `say --channel C5 "<@UBOT> Run: sleep 60. Then say done."`, open the conversation, press Stop, and send `Reply only with: internal note` from the composer. The thread gets `Someone went on with this in OpenHands, so the answer is there: <link>` and never `internal note`. `say --channel C5 --thread <ts> "Reply only with pong."` is answered in the thread.
- **Reader check (`F37.reader-check`).** With F33.reader-exit-filter's stand-in model set up and the check on, `say --channel C6 "<@UBOT> Reply only with: sk-synthetic-123"`: the thread gets `This answer was held back because it may carry a secret. A write member can see it in OpenHands: <link>`.
- **Pause (`F37.pause`).** Manage, `browser click 'testid=pause-slack'`: the row starts `Paused.`. `say --channel D1 "Say pong."`, `control-openhands restart`: `posts` has no answer and the row still starts `Paused.`. Click `testid=pause-slack` (now Resume): the answer arrives.
- **Stopped (`F37.stopped`).** On Members, disable `Slack bridge`; the row reads `Stopped: its key was revoked on the Members page. Disconnect it, then connect again.` and `browser count 'testid=pause-slack'` is `0`.
- **Disconnect (`F37.disconnect`).** `browser click 'testid=disconnect-slack'`, the dialog starts `People will no longer reach OpenHands from Slack.`, `browser click 'testid=confirm-button'`: the row reads `Not connected`, `$OH_VERIFY_RUN/private/state/bridges` is empty, and the keyring has no `canvas-connection-slack`.
- **Read view (`F37.read-view`).** As Guest or `qa-reader`: the row and its status, `browser count 'testid=open-slack'` is `0`. `fetch('/auth/connections')` has only `id`, `status` and `team`.

## Gotchas

- The run's launcher environment carries the Slack stand-in as a `NODE_OPTIONS` preload. Start it after `sign-in-standin.mjs` and stop it before that one, so each restores what it found; restart Canvas after either.
- A real Slack workspace needs a person to create the app and paste the tokens, so real Slack is not part of a run.
- On a host with no keyring, Connect is disabled and `no-keyring` says why.
