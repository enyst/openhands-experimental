# Nightly Canvas Verify evidence for December 26, 2026

- Canvas main and runtime source `3852847305308b554e0c132bcefa45f54fddc40186cfb2e726406551da284873`
- Paired Server and SDK main `5a530c33aa48730b0831e3fe5f78647979ce4db872249165bcefbf822898fe77`
- Loaded Canvas build `d8e941593fc6283f`. Server and SDK both reported 1.67.0. Canvas requires at least 1.64.0.

Canvas #118 adds Connections between Secrets and Members for a signed-in Canvas member. The local command menu now has 18 desktop options and 17 phone options. The desktop Settings navigation and the phone Settings hub each list 12 links. The existing member-independent option counts are unchanged by this change.

Two isolated `control-openhands launch --new --sdk-path` runs used the clean pinned Server checkout, private local state, and separate Chromium profiles. Both browsers read the same build stamp from their serving ingress and loaded its assets. Desktop was 1440 × 1000 and phone was 390 × 844. In both runs, all 17 command-menu destinations opened and closed the menu. The Settings links opened their targets. Desktop reported one current link per page and phone returned to the hub with Back. The evidence includes the no-result and reset behavior, keyboard selection, and desktop sidebar toggle. [Desktop observations](desktop-navigation.json) · [Phone observations](phone-navigation.json)

Both browsers reported zero page errors. Automation requests returned 404 in these local member-sign-in runs, where Automation is off. The map, route coverage, and cited test ID checks passed. [Map check](map-check.json) · [Route coverage](map-coverage.json) · [Test IDs](map-testids.json)

The December 8 maintenance baseline remains held. This delta proves the local navigation assertions in F02 and F09. Full maintenance, linked-issue replays, Automation, and live providers remain open. No provider request was needed for these assertions.
