# Experimental Verify evidence for 2026-12-20

The local writer run paired Canvas main `7ebf1c5cadcc4c7ea639e37dc704839b1d206f2f33cfb7384caf8cacac47a73a` with Server and SDK main `3f12276160c7995aa61199c86d21e4adf47d3a14bc50a31b50963dd0c6c5c156`. Canvas served build `da84ef5efc8667ca`. The [paired boot evidence](paired-source.json) records Server and SDK 1.67.0 against Canvas's 1.64.0 minimum and verifies the editable packages against their pinned source. No provider calls were made.

| Recipe | Desktop 1440 × 1000 | Phone 390 × 844 |
|---|---|---|
| `F30.open` | Ordered keys, labels, descriptions and notice matched the API | Same assertions on the phone page |
| `F30.toggle` (Decision cards, successful save) | Off → on → reload → off | Off → on → reload → off |
| `F30.message-queue-toggle` | Off → on → reload → off. [Enabled after reload](desktop-queue-enabled.png) | Off → on → reload → off. [Enabled after reload](phone-queue-enabled.png) |

The [desktop](desktop-settings.json) and [phone](phone-settings.json) captures include the loaded build and the raw Queue messages state before and after the browser clicks. Each viewport showed zero browser page errors. The recorded Automation health, version, capabilities and telemetry requests returned 404 because this Experimental launcher runs with Automation disabled. The [static checks](static-checks.json) cover the feature index, cross-repository feature links and cited test IDs.

The accepted baseline stays at `624d172a72c0ea89f37a25c4b7496d92e1c02a813a43c36b7cd6102948f97903`. The delta touches 33 of 35 families. The full runtime pass, affected composer queue controls, linked-issue replays, model-backed and hosted paths, and disabled Automation coverage remain open. The non-loopback HTTP origin reached Canvas sign-in in an insecure context. Starting and streaming a signed-in LAN conversation remains unverified. There is no dependency PR.
