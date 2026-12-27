# Nightly Canvas Verify evidence for December 27, 2026

- Canvas main and runtime source `a800e66ec9d9f49b0f32a235f3459b09db35009a68039268a8d0612899d6162c`
- Paired Server and SDK main `0cca411776c8eb9609aba022cc3d65f4e663b900c59f5a3f543a824f74f9cb06`
- Loaded Canvas build `2156cf4283ed9a7c`. Paired Server and SDK both reported 1.67.0 against Canvas's 1.64.0 minimum.

On two fresh paired stacks, the original `control-openhands onboard --skip` returned success after reporting only telemetry consent. The composer wait timed out and the browser showed **Choose your agent** with **Skip for now** still available. Clicking it through the browser opened the app.

On two more fresh paired stacks, the updated command waited for the consent form to close and the next screen to render. It reported both consent and skipping onboarding. The composer appeared and remained visible after reload. Running the command again reported that no dialog needed attention. Each browser independently read the build stamp and loaded its assets. [Desktop at 1440 × 1000](onboarding-desktop.json) · [Phone at 390 × 844](onboarding-phone.json)

Replay with the checked-in control CLI, system Chromium, private launcher state, and a synthetic local write member. Use a fresh run for each viewport. The checks exercise the consent dialog and **Skip for now** in the real browser without a model call.

~~~sh
export OH_VERIFY_RUN=$(control-openhands launch --new --sdk-path "$PINNED_SERVER" --print-run)
control-openhands doctor
control-openhands browser viewport desktop # or phone
control-openhands login --link
control-openhands browser wait 'testid=telemetry-consent-form'
control-openhands onboard --skip --stay
control-openhands browser wait 'testid=chat-input'
control-openhands browser reload
control-openhands browser wait 'testid=chat-input'
control-openhands onboard --skip --stay
control-openhands browser errors --app-only
control-openhands stop
~~~

All 95 tests in `control-openhands.test.mjs` passed. Both viewports had zero page errors. The pre-sign-in session probe returned 401, and Automation returned 404 on this local front where the service is off.

The Canvas maintenance baseline stays at `624d172a72c0ea89f37a25c4b7496d92e1c02a813a43c36b7cd6102948f97903`. This evidence covers the CLI setup used by the F01 skip path. Full maintenance, issue replays, and provider-backed behavior remain open.
