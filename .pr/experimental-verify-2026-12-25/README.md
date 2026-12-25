# Nightly Canvas Verify evidence for December 25, 2026

- Canvas main and verification target `e3f6728d56f179f9b8eba27c944096d32ce529c64bc1c75fcd86523b760a2a64`
- Server and SDK main `096907fd5737c4745162d3cd09b444037dacd61b1db0dc31005e888dc3a7461c`
- Loaded Canvas build `abc335fa279126e0` with Server 1.67.0. Canvas requires at least 1.64.0.

The same source pins backed two separate Chromium runs with fresh browser profiles and loopback state. The browser loaded the same build stamp at 1440 × 1000 and 390 × 844. The Server endpoint does not include a Git SHA for the local editable install. The running interpreter's package origins resolve to the pinned Server checkout, and its API, status and project modules match files in that clean checkout. [Source provenance](paired-source-provenance.json)

`F02.command-menu-items` covered all 16 visible navigation items while signed in as a member of the local Canvas host. The menu includes Automations even though the Automation service is disabled. Each arrived at the expected page and the menu closed. Conversation limits and Members were present at both widths. Desktop had one additional action, Toggle sidebar, which collapsed and expanded the rail. Customize and Settings had different landing pages by viewport. The same search for Condenser returned zero matches in both Local runs. New Chat also navigated to Conversations from Application settings. The empty search retained the current page on Enter. Clearing it restored 17 desktop and 16 phone options. Keyboard selection wrapped to Toggle sidebar on desktop and Experimental on phone. The Runtime description and item order match both snapshots. [Desktop evidence](desktop-command-menu.json) · [Phone evidence](phone-command-menu.json)

Both runs had zero browser page errors. Automation requests returned 404 in the source stack because Automation was disabled. The map check, route coverage and cited test ID check passed. [Map check](map-check.json) · [Coverage](map-coverage.json) · [Test IDs](map-testids.json)

The December 8 maintenance baseline remains held. This change covers the Local command menu. Live provider features, Automation, and the complete maintenance and linked-issue replays remain open.
