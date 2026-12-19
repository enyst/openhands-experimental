# Experimental Verify evidence for 2026-12-19

Canvas source `eeb1130eac3952b1e6b693b11e2006ce495fdee6a751dabd653d2a522e085005` paired with Server and SDK source `3f12276160c7995aa61199c86d21e4adf47d3a14bc50a31b50963dd0c6c5c156`. The real launcher and browser doctor passed on Canvas build `da84ef5efc8667ca`, Server and SDK 1.67.0, and a Canvas minimum of 1.64.0. [Paired source](paired-source.json)

At desktop and phone widths, the Experimental Settings page rendered all eight Server switches in order with their labels and descriptions and the compatibility notice. The retired Conversation reactions switch and a Save button were absent. Clicking Decision cards saved immediately. On each viewport the API reported it enabled, the checkbox stayed checked after reload, and a second click restored it to off. Both drives matched the loaded build and had no horizontal overflow or page exceptions. The configured-off Automation endpoints returned their expected 404 responses.

- Desktop [assertions](desktop-catalog.json), [catalog](desktop-catalog-current.png), and [persisted switch](desktop-persisted.png)
- Phone [assertions](phone-catalog.json), [catalog](phone-catalog-current.png), and [persisted switch](phone-persisted.png)

The legacy reaction recipes address their own switch, which keeps the current Decision cards check independent. A separate comparison run used Server and SDK `6601b7c3709673e0ee17d70294d277608c6f8afca3ce8a6bf478837d1d6a8a23`, which still serves the flag. The browser enabled, disabled and restored the flag at both widths. These [legacy switch results](legacy-switch.json) cover only flag setup and restoration.

For the failed-toggle recipe, a controlled outage of the disposable Agent Server returned 503 and produced both known error toasts at each width. The Experimental page showed its load error, and doctor passed after each restart. The expected behavior remains one toast. [Failed-toggle evidence](failed-toggle.json) · [Open upstream issue](https://github.com/OpenHands/OpenHands/issues/19933)

This delta covers the current local catalog, both toggle branches, and the legacy reaction flag setup. Model-backed reaction and Helper behavior still require separate evidence. The bootstrap also lacks required model, Automation, hosted backend and other family and issue-closure checks. The Canvas maintenance baseline stays at `624d172a72c0ea89f37a25c4b7496d92e1c02a813a43c36b7cd6102948f97903`. There is no dependency PR.
