# Experimental Verify nightly · 2026-12-31

`F26.paired-boot` requires evidence from the signed-in Canvas Home on the pinned stack. The default doctor can pass on the signed-out landing page. `doctor --require-home` additionally checks the active browser tab for Home on the run’s origin and rejects visible onboarding and telemetry overlays.

| Runtime input | Pin |
| --- | --- |
| Exact Canvas main and Canvas source tested | `095ca30f7e796558bcf3b9a91d2d4bb04f566ab184539a6d76926d41045a60bf` |
| Paired Server and SDK source | `c20f0783bd85f12c9269c7cf760adef222bb113d22fa8253f194d1c6b2d7dcad` |
| Canvas build loaded in both tabs | `272b23361da06f3e` |
| Tested verifier code commit | `f5d7bc8de6e10b8ec20c66788531465e937d014048d0576819a0d8043d15ed1d` |

The build ran on loopback with an editable Server and SDK 1.67.0 from the pinned checkout. The Server reported its full source SHA and passed Canvas’s 1.64.0 minimum. The initial local-package launch hit a dependency fetch failure, so the verified stack used the same pinned source through the launcher's explicit `--server-command` path with its locked Python environment. Sign-in used the launcher’s one-time link in a disposable local browser. There were no live model calls.

The default doctor passed before sign-in. The strict check exited 3 signed out, with the onboarding preview visible, and from the Application settings tab. It exited 0 on signed-in Home at **1440 × 1000** and **390 × 844**. Both tabs loaded the stamped build’s JavaScript and recorded zero uncaught page errors. The evidence records the expected 404 responses from the unavailable automation service separately.

[Desktop capture](desktop.png) · [Phone capture](phone.png) · [Boot results](paired-boot.json)

The Canvas verifier tests, cross-repository map check, route coverage, and strict test-ID audit passed. The December 8 maintenance baseline stays at `624d172a72c0ea89f37a25c4b7496d92e1c02a813a43c36b7cd6102948f97903`. Source ownership matched 35 of 37 Canvas families across the delta. This PR records the paired boot check. The full family sweep and linked-issue replays require further coverage, including automation, approved model and ACP entry points, and protected-runtime fixtures. There is no dependency PR.
