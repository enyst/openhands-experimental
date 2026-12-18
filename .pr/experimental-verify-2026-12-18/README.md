# Experimental Verify evidence for 2026-12-18

The Canvas source was `9a04e5dc9b17eed2f907acc1bb0d3a16465dcb295cb171f375c52e743afe503f`.
The paired Server and SDK source was `bcbd73d6abfba35cfedb12d8f928d9ee19631f118246fabeecbeb60a3b929d15`.
The Canvas launcher and browser doctor passed with build `0155b27992d2c3de` and Server and SDK 1.67.0 against Canvas's 1.64.0 minimum. The paired Python package files matched the pinned source. [Source identity](paired-source.json)

A fresh paired launcher, a synthetic local writer and Chromium exercised the Settings shell through its normal desktop and phone entry points. Both viewports showed the same eleven ordered labels and paths, with Conversation limits between Verification and Runtime and Members between Secrets and Experimental. The desktop entry opened the Limits page and marked just its link current. At 390 × 844, Back returned from Limits to the Settings hub. The navigation fit both viewports. On both, searching for Conversation limits in the command menu showed the selected Limits result and the Runtime result. Selecting Limits opened its form. Each viewport independently matched the loaded build marker. The app error sweep found no page errors during this drive. Disabled Automation endpoints returned their expected 404 responses.

[Desktop checks](desktop-nav-checks.json), [desktop navigation](nav-order-desktop.png) and [desktop destination](limits-desktop.png). [Phone checks](phone-nav-checks.json), [phone navigation](nav-order-phone.png) and [phone destination](limits-phone.png).

This delta corrects F09's inventory, destination, header and command assertions. The bootstrap range still lacks required model, hosted backend, Automation and other runtime evidence. Some issue closure and recipe results are outside this run's scope or remain open. The Canvas maintenance baseline remains `624d172a72c0ea89f37a25c4b7496d92e1c02a813a43c36b7cd6102948f97903`. There is no dependency PR.
