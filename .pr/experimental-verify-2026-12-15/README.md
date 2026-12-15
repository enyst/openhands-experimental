# Experimental Verify delta for 2026-12-15

| | Exact revision |
| --- | --- |
| Canvas main tested | `9005c3826dcd8af4b3b95fa7b102606fe69d30add9bf69be53d700f120a7ca51` |
| Paired Agent Server and SDK main | `c22e9505780d267b38b9e98db0047239096ff7e16babfbd7d56999f5e4159296` |
| Canvas maintenance baseline held | `624d172a72c0ea89f37a25c4b7496d92e1c02a813a43c36b7cd6102948f97903` |
| Canvas build loaded | `03f40905add91f4e` |

The run used `control-openhands launch --new --sdk-path <pinned Server checkout>`, system Chromium, and the checked-in synthetic GitHub/Google stand-in with its private keyring. The loaded Python files matched the pinned tree byte for byte across Agent Server (134), SDK (333), tools (113), and workspaces (14). The paired wheel's `/server_info` reported version `1.67.0` and an unknown Git SHA. The [doctor output](paired-doctor.json) records the loaded Canvas build, successful gated access, and the Server version above Canvas's minimum.

| Feature | Expected and observed | Evidence |
| --- | --- | --- |
| `F33.member-backend-key` | A signed-in writer and invited reader see Local connected, an editable name, and zero API Key inputs. In each viewport both roles renamed Local, waited for the new row, verified the stored key stayed empty, and restored the name. | [Desktop writer](desktop-write.txt), [desktop reader](desktop-read.txt), [phone writer](phone-write.txt), [phone reader](phone-read.txt). [Desktop edit](desktop-write.png), [phone edit](phone-read.png). |
| `F33.sign-in-gate` | A fresh signed-out browser opening Members goes to sign-in with the original return URL. Signed-out settings requests get 401. | [Desktop](desktop-signed-out.png), [phone](phone-signed-out.png). |
| `F33.agent-keys` | The supported Bearer header accepts synthetic agent keys. The retired header is rejected. The read agent reads but cannot update Projects. The write agent updates Projects and the test restores its earlier setting. | [Front HTTP statuses](front-api-status.txt). |
| `F33.guest` and `F34.guest-view` | The closed Canvas #56 scenario passes from a clean browser profile at both widths. The direct Members route reaches the read-only view as Guest. | [Desktop](desktop-guest-members.png), [phone](phone-guest-members.png). |

Canvas #44 changed the front's credential contract. The prior Edit backend recipe expected a write through the retired header. The corrected recipe keeps the signed-out and role assertions and exercises the supported entry points.

The bootstrap delta directly affected 28 Canvas families before expanding shared consumers. The matched boot and F33 evidence above is partial coverage. Full feature and viewport evidence is incomplete. The paired front disables the Automation service. Live-provider, ACP, alternate compatible backend, and other environment-dependent cases need their documented fixtures. The maintenance baseline stays held. There is no product-fix dependency for this correction.

## Additional targeted checks

| Recipe | Expected and observed | Evidence |
| --- | --- | --- |
| `F16.quiet-view` | A loopback-scripted conversation makes a terminal call and finishes. Quiet view survives reload and hides the tool group while keeping the prompt and final reply. Switching it off restores the group. | [Desktop](F16-desktop.txt), [phone](F16-phone.txt). |
| `F30.intelligent-ui-setup` | The daily limit changes to 0.15 on desktop and 0.35 on phone. The input and API show the new value after reload. | [Desktop](F30-desktop.txt), [phone](F30-phone.txt). |
| `F32.archive` | Each viewport archives its own disposable project. The board and coordinator show the archived notice and the Server reports an archive timestamp. | [Desktop](F32-desktop.txt), [phone](F32-phone.txt). |
| `F35.open`, `F35.resolve-reopen` | Four Inbox groups are present. Resolve removes the synthetic conversation from Idle and moves it to Resolved. Reopen restores it to Idle and removes it from Resolved. | [Desktop](F35-desktop.txt), [phone](F35-phone.txt). |

The [surface smoke](surface-smoke.tsv) recorded 43 matching assertions and 15 unverified observations across both viewports. Surface smoke does not provide full recipe or family coverage. The phone command menu also accepted search text, let Escape close only the command menu, and navigated to Secrets on Enter. The non-loopback HTTP fixture reached the signed-in page. The conversation did not complete there, so `F26.lan-http-origin` remains unverified.

`F27.project-usage` passes on desktop and phone. The coordinator’s Usage card shows the total and both project conversation rows. The worker link opens the correct conversation. The worker’s own Usage view has no project card. Its reply came from a loopback scripted provider. [Desktop](F27-desktop.txt), [phone](F27-phone.txt), [project usage response](F27-project-usage-api.json). Mixed currencies, partial totals, and older Servers were outside this proof.
