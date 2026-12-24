# Nightly Canvas Verify evidence for December 24, 2026

- Comparison target `58a5e15bce8dd7a541c978b3da2dfadab7124a0a803657c25c76b355edd48445`, loaded build `c43fc0b3bd0e3804`
- Canvas baseline `624d172a72c0ea89f37a25c4b7496d92e1c02a813a43c36b7cd6102948f97903`, loaded build `98c63fa9b5d2c460`
- Both checkouts used source-built Server and SDK `9e0bb8f3b0c286ab2e949c446f91153a6ae955186507f5ce1a5ad1e548419eb0` and fresh Chromium profiles.

Canvas main then advanced to `5e530b9d2944502c7daa60695e7156cf445cbec365dcdc84cdd1d228ca5a7b2a` with a change to the Server source pin. The updated pin `096907fd5737c4745162d3cd09b444037dacd61b1db0dc31005e888dc3a7461c` contains only Verify map and evidence changes. The new paired source build `abc335fa279126e0` passed boot, desktop search navigation, and both phone entry points. [Repinned browser evidence](phone-command-menu.json)

The original drawer focus failure reproduced twice on the baseline. The same steps on pinned main twice focused the search input, accepted `secrets`, navigated to Secrets on Enter, and closed the drawer. The Control+k entry point reproduced the same historical focus failure and passed on pinned main. A desktop control passed on the target build. [Browser evidence](phone-command-menu.json)

The fix entered Experimental Canvas through the December 15 upstream sync. The phone menu now exposes 16 actions, and **Toggle sidebar** remains unavailable at phone width. [Experimental Canvas #59](https://github.com/enyst/openhands-experimental/pull/59) · [Upstream issue #20033](https://github.com/OpenHands/OpenHands/issues/20033)

To reproduce, use the `F02.command-menu-phone` recipe on a source-built run at each pin. Set the phone viewport, open the drawer from `/conversations`, open command search from the drawer or with Control+k, and compare the focused element, typed value, final URL and drawer state. The browser probes use the loaded build marker rather than the checkout name.

The Canvas baseline stays at its December 8 commit. Provider-backed, automation and full maintenance coverage remain incomplete.
