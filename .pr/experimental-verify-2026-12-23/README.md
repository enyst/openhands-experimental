# Canvas prompt attribution on December 23, 2026

- Canvas main `e5a46331471d23e03522741ab2b85b29ff3ae8840aeae266ec423bd63e380bb7`
- Server and SDK main `637b2678da441ae1470f10e8c6276b11b56d326c22730713454cc255ec59bfa0`
- Canvas build `a9e2a12acfbf88c8`, Server `1.67.0`, Canvas minimum `1.64.0`
- `F33.prompt-author`, covering the behavior introduced by Server #74

The paired source stack passed [boot and compatibility](doctor.json). A loopback sign-in stand-in created a writer, read member and bridge agent. A separate disposable conversation for each viewport received three `run: false` prompts. Each viewer started with a fresh Chromium profile and reloaded the conversation. The observations include the stamp fetched by the loaded page and its loaded application assets. The audit rows are projections for the three synthetic posts in each conversation.

| Viewport | Writer | Read member | Server |
| --- | --- | --- | --- |
| 1440 × 1000 | [Screenshot](desktop-writer.png), [DOM and build](desktop-writer-observed.json) | [Screenshot](desktop-reader.png), [DOM and build](desktop-reader-observed.json) | [Event authors](desktop-event-authors.json), [audit](desktop-audit.json) |
| 390 × 844 | [Screenshot](phone-writer.png), [DOM and build](phone-writer-observed.json) | [Screenshot](phone-reader.png), [DOM and build](phone-reader-observed.json) | [Event authors](phone-event-authors.json), [audit](phone-audit.json) |

Both writers saw their own bubble without a label and saw the bridge and outside person as distinct senders. Both readers saw all three names. The bridge's authenticated identity stayed the same in both audit rows. Only its relayed prompt had `on_behalf_of`. The test used no Slack service or model provider.

The Canvas map baseline stays at `624d172a72c0ea89f37a25c4b7496d92e1c02a813a43c36b7cd6102948f97903`. Full maintenance coverage remains incomplete, including provider-backed behavior and linked-issue replays. The new recipe applies only to the synthetic attribution path above.
