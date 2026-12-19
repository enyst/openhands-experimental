# F30 — Experimental features and reactions

Settings → Experimental lists the features a user can turn on or off for
themselves. The list, labels and descriptions come from the Agent Server, and
a change applies to conversations started afterwards. A notice under the list
says experimental features can change and are not guaranteed to stay
backwards compatible. The page and its navigation entries exist only for local
backends; Cloud does not show them. With **Conversation reactions** on, the
agent can put an emoji reaction on the user's messages, and the user can react
to the agent's messages from a small picker under each one. The agent sees the
user's reactions on its next turn. Conversation mentions are no longer a
switch in Canvas: the `#` list and mention links always work (F05, F06).

Source: `src/routes/experimental-settings.tsx`, `src/api/experimental-features-service/`, `src/api/conversation-reactions-service/`, `src/hooks/query/use-experimental-features.ts`, `src/hooks/mutation/use-update-experimental-feature.ts`, `src/components/features/chat/message-reactions.tsx`, `src/hooks/use-settings-nav-items.ts`, `src/components/features/intelligent-ui/`, `src/api/intelligent-ui-service/`, `src/hooks/query/use-intelligent-ui.ts`.

Server: F18, F37.

## Sub-features

- `F30.open`: `/settings/experimental` shows the heading **Experimental**, one switch per server feature (`experimental-switch-<key>`) with its label and description, in the order `GET /api/settings/experimental` returns them, and the notice `Experimental features can change significantly and are not guaranteed to stay backwards compatible.` (`experimental-notice`) below the list.
- `F30.toggle`: clicking a switch saves at once (no Save button): `GET /api/settings/experimental` reports the new `enabled` value, and the switch keeps it after `browser reload`. Expected: a switch that fails to save shows one error toast. Known failure ([#19933](https://github.com/OpenHands/OpenHands/issues/19933), replayed on Experimental 2026-12-19): with the Agent Server stopped, the Experimental front returns 503 for the switch PATCH. One click shows two toasts, `An error occurred` at once and `Could not change the feature. Please try again.` about 5 s later.
- `F30.agent-reacts`: with `conversation_reactions` on, a conversation started afterwards whose prompt asks the agent to react with 👀 shows a 👀 chip (`reaction-eyes`) under the user's message, and no tool card for the `react` call.
- `F30.user-reacts`: hovering the agent's last message shows **Add reaction** (`add-reaction`); picking 👍 in the picker (`reaction-picker-+1`) shows the chip at once, and `conversation events <id> --kinds ReactionEvent --from-start` lists a user `ReactionEvent`. The agent's next turn sees it: its reply mentions the 👍 (whether it takes a reaction as consent is the model's choice).
- `F30.picker-placement`: the picker opens beside its button when it fits and above it when it does not (`reaction-picker` `data-placement` is `beside` or `above`); either way it stays inside the viewport, also at `browser viewport phone`.
- `F30.conversation-mentions`: Canvas reads no `conversation_mentions` switch. An Agent Server up to 1.69.0 still lists **Conversation mentions** here (`experimental-switch-conversation_mentions`) and it still gives new conversations `find_conversations` and `read_conversation` while on; the composer's `#` list (F05.conversation-mention-picker) and mention links (F06.conversation-mention-link) work whatever its state. A server with OpenHands/software-agent-sdk#7474 lists no such switch; the tools are picked per agent profile (Agents → Tools → Choose).
- `F30.intelligent-ui-setup`: with **Intelligent interface** on, settings under the switch (`helper-settings`) show the Helper status, saved LLM profiles cheapest first (`helper-profile`, with cost per use when known), and the daily limit (`helper-daily-limit`, default 0.25, saved on blur). With no saved profiles the panel links to LLM settings. Picking **Off** clears the profile. With a profile selected, `helper-spend` shows today’s and this week’s usage. Reaching the limit shows `helper-paused`; repeated Helper failures show `helper-failing` and **Test again** (`helper-test-again`).
- `F30.model-roles`: retired by [Canvas #27](https://github.com/enyst/openhands-experimental/pull/27). Helper settings are covered under Intelligent interface on this page.
- `F30.helper-niceties`: with a Helper ready, project board cards show a ✦ one-line summary after each turn, and a finished conversation shows the helper's first suggested reply as ghost text in the empty composer (`chat-input` `data-placeholder` "✦ <reply>", followed by a small ⇥ key from `data-tab-hint`; the accessible name ends with "Tab to use"); Tab fills the input and does not send, and typed text is never replaced. Paused, failing or flag off: neither shows.
- `F30.flag-off`: with `conversation_reactions` off, a new conversation shows no `add-reaction` button and the agent has no `react` tool.

## How to get to it (user POV)

- Sidebar settings gear (`backend-selector-settings-link`), then **Experimental** in the settings navigation (`sidebar-settings-/settings/experimental`).
- Direct URL `/settings/experimental`.
- Command menu (`Control+k` or `Meta+k`): search "Experimental" and choose **Experimental**.
- Reactions: under the agent's messages in any conversation started while `conversation_reactions` is on.

## Driving it with control-openhands

Preconditions:

- Baseline state. Agent-generated reactions and Helper suggestions use an LLM.
- Use `ask_user` (**Decision cards**) for the catalog and successful toggle checks. Start with it off and restore it to off after each viewport. Read `GET /api/settings/experimental` by key; the paired Experimental Server has retired the `conversation_reactions` switch. The legacy reaction flag recipes require a Server that still lists it.
- Before the legacy reaction walkthrough, inspect `conversation_reactions` in the settings API. If it is off, click `testid=experimental-switch-conversation_reactions` with `--force`. Confirm that `control-openhands api GET /api/settings/experimental | jq -e '.body[] | select(.key == "conversation_reactions" and .enabled == true)'` succeeds before starting a conversation.

Bullets:

- **Open (`F30.open`).** At `browser viewport desktop` and `browser viewport phone`, open `/settings/experimental` and wait for `testid=experimental-switch-ask_user` with `--state attached`. Compare the displayed switches with the ordered keys in `control-openhands api GET /api/settings/experimental`. Read `browser text 'testid=experimental-settings-screen'` and match each label and description to the API. Read `browser text 'testid=experimental-notice'` and check its compatibility text. On the paired Experimental Server the retired `experimental-switch-conversation_reactions` count is zero. Capture the page separately at both viewports.
- **Toggle (`F30.toggle`).** At each viewport, check that `ask_user` starts off and there is no Save button. Run `control-openhands browser click 'testid=experimental-switch-ask_user' --force`, then confirm `control-openhands api GET /api/settings/experimental | jq -e '.body[] | select(.key == "ask_user" and .enabled == true)'`. Reload and wait for `'[data-testid="experimental-switch-ask_user"]:checked'` with `--state attached`. Capture each viewport before clicking the switch again. Confirm the API reports `ask_user` off and the checkbox is unchecked before moving on.
- **Agent reacts (`F30.agent-reacts`).** `control-openhands conversation start --prompt "React with the 👀 emoji on this message using your react tool. Then ask me one yes/no question: should you create the file qa-sync.txt containing the word approved? Do not create it yet; end your turn after asking." --wait --timeout 300`, then `control-openhands browser wait 'testid=agent-message'` and `control-openhands browser count 'testid=reaction-eyes'` (`1`).
- **User reacts (`F30.user-reacts`).** `control-openhands browser hover 'testid=agent-message >> nth=-1'`, `control-openhands browser click 'testid=agent-message >> nth=-1 >> testid=add-reaction' --force`, `control-openhands browser click 'testid=reaction-picker-+1'`, `control-openhands browser screenshot --feature F30.user-reacts --name reacted`. `control-openhands conversation events <id> --kinds ReactionEvent --from-start --full` lists an agent and a user `ReactionEvent`. `control-openhands conversation send <id> --prompt "Status?" --wait`: the agent's reply (`conversation events <id> --last 4 --full`) mentions the 👍 on its question.
- **Picker placement (`F30.picker-placement`).** `control-openhands browser viewport phone`, hover the last agent message and click `add-reaction` as above, then `control-openhands browser attr 'testid=reaction-picker' data-placement` (`beside` or `above`) and `control-openhands browser bbox 'testid=reaction-picker'` (`insideViewport` `true`). Press Escape and `control-openhands browser viewport desktop`.
- **Conversation mentions (`F30.conversation-mentions`).** With the switch off (or absent), run the F05.conversation-mention-picker and F06.conversation-mention-link bullets: both work. On a server with OpenHands/software-agent-sdk#7474, `control-openhands browser count 'testid=experimental-switch-conversation_mentions'` is `0`.
- **Failed switch (`F30.toggle`, #19933).** On an owned run, open `/settings/experimental` at the viewport being checked. Clear `browser toasts --history` and `browser network` with `--clear`. Run `control-openhands service stop agent-server`, click `testid=experimental-switch-ask_user` with `--force`, and wait 10 s. Inspect `browser toasts --history` for the expected single toast and `browser network --filter experimental` for the PATCH to `/api/settings/experimental/ask_user` (503 on the Experimental front). In the known failure, two toasts appear and the page then reads `Could not load experimental features from the agent server.` Run `control-openhands restart` and `doctor` before the next viewport.
- **Helper settings (`F30.intelligent-ui-setup`).** Run `control-openhands api PATCH /api/settings/experimental/intelligent_ui --data '{"enabled":true}' --write`, then open `/settings/experimental` and wait for `testid=helper-settings`. With no configured Helper, it shows an off status and daily limit. Fill `testid=helper-daily-limit` with `0.15`, press Tab with that selector, reload, and check that the input and `GET /api/settings/intelligent-ui` still report `0.15`. Repeat at phone width starting from a different value (fill `0.35`), so a failed save cannot pass by reading the desktop value back, then restore `0.25`. Capture the panel and persisted value on both viewports. With fixture profiles, also check selection and Off against the same API, and check that usage and the paused or failing status match the corresponding run state. For **Test again**, use a local provider fixture with explicitly scripted failure and recovery.
- **Helper suggestions (`F30.helper-niceties`).** With a working Helper and Projects enabled, start a project, let its workers finish, and check the board summary against `GET /api/projects/<id>/conversations`. Open a finished conversation where the Helper produced a reply. Check that `testid=chat-input` has the suggestion in `data-placeholder` with the Tab hint, that Tab puts the suggestion into the input without sending it, and that typing text hides the suggestion. The API response and visual hint need separate evidence. This recipe needs a working model.
- **Flag off (`F30.flag-off`).** On a Server that lists the legacy switch, open `/settings/experimental` and click `testid=experimental-switch-conversation_reactions` with `--force` when it is on. Confirm the API reports `conversation_reactions` off. Start a new conversation with any prompt and check `control-openhands browser count 'testid=add-reaction'` is `0`. Return to Experimental settings, click the legacy switch and confirm the API reports it on again.

## Gotchas

- A flag change applies to conversations started afterwards; a conversation started while the flag was on keeps its `react` tool after the flag is turned off.
- The switch is a visually hidden checkbox: click it with `--force`, and read the state from the API rather than the DOM.
- The add-reaction button appears on hover: hover the message first, or click with `--force`.
- Cloud backends never show this page or its navigation entries; driving them needs a Cloud account and is blocked here.
