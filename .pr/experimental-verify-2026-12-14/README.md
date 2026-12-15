# Experimental Verify evidence for 2026-12-14

Canvas main was `6e651c7406f2367395b84030d21ad6c65f4daf884aaf166e79552462a7331c9a`.
The paired Agent Server main was `25a4f5283e1d8098050116fdabd1922ae298f7a3f3de14aaac1ba9d3e8dfe669`.
Both browser viewports loaded Canvas build `8456fac0a5cc5166` on the local source-built stack.

| Recipe | Observed behavior | Evidence |
| --- | --- | --- |
| F35.open and F35.resolve-reopen | Four Inbox groups displayed. A synthetic idle conversation moved into Resolved and returned to Idle after reopening. | [Desktop](inbox-resolved-desktop.png), [phone](inbox-resolved-phone.png) |
| F16.quiet-view | The preference survived reload. A scripted terminal turn kept its question and final reply while hiding the tool group on both viewports. | [Desktop](quiet-desktop.png), [phone](quiet-phone.png) |
| F30.intelligent-ui-setup | The Helper panel was shown beneath Intelligent interface. The daily limit was edited and persisted across reload on desktop and phone. | Replay below. |
| F32.archive | The archive action set the Server timestamp and showed the archived state on desktop and phone. The desktop fixture coordinator also showed the notice when opened at phone width. | [Desktop](project-archived-desktop.png), [phone](project-archived-phone.png) |

Map structure, route/component ownership and test IDs passed the corrected static checks.
The maintenance baseline stays at `624d172a72c0ea89f37a25c4b7496d92e1c02a813a43c36b7cd6102948f97903`.
This evidence covers the listed recipes and omits live model behavior and the remaining full-wave cases.

## Replay for the review (2026-12-15)

The review asked for the steps the screenshots did not show. They were run again on the same Canvas head, `f9bee572cdda`, which loaded the same build `8456fac0a5cc5166`, and Agent Server main `25a4f5283e1d`. Each viewport has a transcript of every command and its JSON output: [desktop](replay-2026-12-15/desktop.txt), [phone](replay-2026-12-15/phone.txt).

| Recipe | Before | After | Evidence |
| --- | --- | --- | --- |
| F35.resolve-reopen | The fixture is in Idle. Resolve detaches it from Idle and it shows in Resolved. | Reopen detaches it from Resolved. It is back in Idle (count 1), and Resolved has none (count 0). | Desktop [resolved](replay-2026-12-15/resolved-desktop.png), [back in Idle](replay-2026-12-15/reopened-idle-desktop.png). Phone drawer [Idle before](replay-2026-12-15/idle-before-phone.png), [resolved](replay-2026-12-15/resolved-phone.png), [back in Idle](replay-2026-12-15/reopened-idle-phone.png). |
| F16.quiet-view | With the switch off, the finished turn shows the prompt, a "Ran echo …" tool group (`event-group-toggle` count 1) and the final reply. | With the switch on and the page reloaded, `.checked` is true. The prompt and reply stay, and the tool group count is 0. When the switch is turned off again, the group comes back. | [Detailed desktop](replay-2026-12-15/detailed-desktop.png), [quiet desktop](replay-2026-12-15/quiet-desktop.png), [detailed phone](replay-2026-12-15/detailed-phone.png), [quiet phone](replay-2026-12-15/quiet-phone.png) |
| F30.intelligent-ui-setup | Desktop starts at 0.25 in both the input and `GET /api/settings/intelligent-ui`. Phone starts at 0.15, which desktop saved. | Desktop saves 0.15 and phone saves 0.35. After a reload, the input and the API both show the new value. The limit is set back to 0.25 at the end. | [Desktop](replay-2026-12-15/helper-limit-desktop.png), [phone](replay-2026-12-15/helper-limit-phone.png) |

The quiet-view turn comes from the Server CLI's loopback `fixture llm-stub`. It made one terminal call, `echo QA_QUIET_TOOL_OUTPUT`, and then gave a fixed reply. The replay found two problems in the F16 recipe, and both are fixed in this PR. First, clicking `testid=quiet-view-switch` times out because the checkbox is visually hidden, so the label has to be clicked instead. Second, an unscoped `wait-text` on phone finds the reply preview in the hidden sidebar row. The F30 recipe now starts the phone run from 0.35.

Side observation, not checked further: on a run with no saved LLM profile, the first Inbox judgment saved the conversation's LLM as the `resolution_judge` profile. That profile then became the active profile and appeared in the composer's model picker.

