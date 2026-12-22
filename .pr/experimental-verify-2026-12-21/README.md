# Experimental Verify evidence for 2026-12-21

Canvas main was e274d4204c3d8d793733139a4f78a3c5d777f195fa87a6b92c5777d6d0e6083a and Server and SDK main was de3d177354eee28fa64856d030c73cfb8cee488bc88b8f02f7d1c1ec26d66d9d. The source-built pair served Canvas build faf66e30de018f3f and Server and SDK 1.67.0 against Canvas's 1.64.0 minimum. Automation answered 404 as configured. Every conversation used a local scripted model and disposable state. The [paired boot record](paired-source.json) contains the launch checks.

| Recipe | Desktop 1440 × 1000 | Phone 390 × 844 |
| --- | --- | --- |
| F05.browser-message-queue | [FIFO, edit, remove and reload](desktop-queue.json) · [Queued drafts](desktop-queued-drafts.png) | [FIFO, edit, remove and reload](phone-queue.json) · [Queued drafts](phone-queued-drafts.png) |
| F05.browser-message-queue, Send now | [One durable message in the active turn](desktop-send-now.json) · [Control](desktop-send-now.png) | [One durable message in the active turn](phone-send-now.json) · [Control](phone-send-now.png) |
| F30.message-queue-toggle | [Enabled after reload](desktop-queue-setting.png) · [API observations](desktop-queue.json) | [Enabled after reload](phone-queue-setting.png) · [API observations](phone-queue.json) |

The two FIFO runs used **Send when it finishes** and Alt+Enter to create drafts. The first draft was absent from Server events while held. Both remaining drafts survived refresh. The scripted request order shows two distinct follow-up turns after the first turn finished, and the durable messages arrived exactly once in order. Separate Send now runs put the draft into the completion request for the active turn immediately after its terminal step. All four queue drives reported zero browser page exceptions. The recorded HTTP errors came from the disabled Automation endpoints.

The [queue ledger](queue-ledger.jsonl) records the four browser queue drives under their new feature ID with distinct viewports and conversations. A [separate run isolation check](queue-isolation.json) changed the model profile, viewport and Queue messages setting in the disposable run. The original conversation, viewport, local model endpoint and Queue messages setting were identical before and after that run stopped.

The accepted Canvas baseline remains 624d172a72c0ea89f37a25c4b7496d92e1c02a813a43c36b7cd6102948f97903. The bootstrap delta touches 34 of 36 families. The full maintenance sweep, issue-closure replays, authenticated LAN conversation streaming, provider-backed and hosted paths, and queue recovery and hold variants still need evidence. The custom-server launcher driver is already tracked in Canvas #108. This verifier update has no dependency PR.
