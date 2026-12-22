# Experimental Verify nightly, 2026-12-22

The source pair was Canvas `8a7e8e3e67462044563163c08dda585e0d5d671846c2fb5f7a44444cb285eaeb` and Server/SDK `7cabeab5dc30d21a2b69149fc0652c4b22c09424027df75304ec6935c763c055`. The Canvas CLI built the frontend and launched the local Server checkout through `--sdk-path`. The [doctor receipt](paired-doctor.json) confirms served build `ee4b2a3a874273be`, Server 1.67.0 against the 1.64.0 minimum, and the expected Automation 404. The local Server reported its version without embedding a Git SHA. The launcher used the pinned checkout path. The project and two `plan.md` versions were created in disposable local state using an inert profile and without a model call.

`F36.versions` passed at 1440 × 1000 and 390 × 844. For each viewport, the selected version rendered its own text and showed its own download label. Each click produced a distinct `plan.md` download. `cmp` matched each file against the corresponding upload byte for byte.

| Viewport | Version 1 | Version 2 |
| --- | --- | --- |
| Desktop | [Receipt](desktop-v1.json), [screenshot](desktop-v1.png) | [Receipt](desktop-v2.json), [screenshot](desktop-v2.png) |
| Phone | [Receipt](phone-v1.json), [screenshot](phone-v1.png) | [Receipt](phone-v2.json), [screenshot](phone-v2.png) |

The [ledger](download-ledger.jsonl) records the viewports and loaded build. [Map check](map-check.json) passes, and [the F36 control inventory](f36-controls.json) accounts for the version download button.

The accepted baseline stays at `624d172a72c0ea89f37a25c4b7496d92e1c02a813a43c36b7cd6102948f97903`. The bootstrap delta touches 34 of 36 families. The full maintenance sweep, issue-closure replays, authenticated LAN conversation streaming, provider-backed cases such as the document coordinator loop, and hosted checks still need evidence. The open document PR #111 covers other document behavior and does not add a version-download assertion. This change has no dependency PR.
