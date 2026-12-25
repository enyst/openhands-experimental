# Nightly Canvas Verify evidence for December 25, 2026

- Canvas main and verification target `35a2b64a347e741d3240dd9576ef61050b70a410d13a3d41a30c5cf12c92aa96`
- Server and SDK main `6d4a67071642f8f01917c54e5d2d93e1146c61d7b3486041a87f824e8829719a`
- Loaded Canvas build `aaea853656eb677e` with Server 1.67.0. Canvas requires at least 1.64.0.

The same source pins backed two separate Chromium runs with fresh browser profiles and loopback state. The browser loaded the same build stamp at 1440 × 1000 and 390 × 844. The Server endpoint does not include a Git SHA for the local editable install. The running interpreter's package origins resolve to the pinned Server checkout, and its API, status and project modules match files in that clean checkout. [Source provenance](paired-source-provenance.json)

`F02.command-menu-items` covered all 16 visible navigation items while signed in as a member of the local Canvas host. The menu includes Automations even though the Automation service is disabled. Each arrived at the expected page and the menu closed. Conversation limits and Members were present at both widths. Desktop had one additional action, Toggle sidebar, which collapsed and expanded the rail. Customize and Settings had different landing pages by viewport. The same search for Condenser returned zero matches in both Local runs. New Chat also navigated to Conversations from Application settings. The empty search retained the current page on Enter. Clearing it restored 17 desktop and 16 phone options. Keyboard selection wrapped to Toggle sidebar on desktop and Experimental on phone. The Runtime description and item order match both snapshots. [Desktop evidence](desktop-command-menu.json) · [Phone evidence](phone-command-menu.json)


Canvas main updated its Server pin after the initial review. The paired source build above was rebuilt and the navigation and search checks were rerun in fresh browser profiles at both widths. The Server pin update contains verifier changes only.

Both runs had zero browser page errors. Automation requests returned 404 in the source stack because Automation was disabled. The map check, route coverage and cited test ID check passed. [Map check](map-check.json) · [Coverage](map-coverage.json) · [Test IDs](map-testids.json)

The December 8 maintenance baseline remains held. This change covers the Local command menu. Live provider features, Automation, and the complete maintenance and linked-issue replays remain open.
