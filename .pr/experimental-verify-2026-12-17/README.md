# Experimental Verify evidence for 2026-12-17

Canvas main was `02803a7b9dbe78b385850db2eaa49a01da35bd30a0fc504fb4c5faf4794c4163`.
The paired Server and SDK main was `cf225ff663cabecc1b180abe4b7bc9167dd28429dd1813e0ab2602ffb5dd2cca`.
Both viewports loaded Canvas build `ee46ac638f217760`.
The source-built Server and SDK reported 1.67.0, above the required 1.64.0. The Python interpreter serving the paired run imported the packages recorded in [paired source](paired-source.json). All tracked Python files in those packages matched the pinned source tree.

F15.conversation-limits passed with a synthetic local writer on desktop and at 390 × 844. Save changed from disabled to enabled after edits. After save and reload, both the form and the settings API reported 450 iterations and a 1.25 USD budget. The form fit each viewport without horizontal overflow. After each drive, restoring 500 iterations and the empty budget returned 500 and null from the settings API.

[Desktop capture](desktop-saved.png) · [phone capture](phone-saved.png) · [desktop ARIA](desktop-saved.aria.txt) · [phone ARIA](phone-saved.aria.txt) · [desktop assertions](desktop-checks.json) · [phone assertions](phone-checks.json) · [viewport ledger](limits-ledger.json).

The paired stack passed its boot and compatibility smoke. The full maintenance pass still has coverage gaps across the bootstrap range, including live model, hosted backend, and launcher Automation recipes. This change documents one proven settings behavior. The maintenance baseline remains at `624d172a72c0ea89f37a25c4b7496d92e1c02a813a43c36b7cd6102948f97903`. There is no dependency PR.
