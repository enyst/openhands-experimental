# Experimental Verify evidence for 2026-12-14

Canvas main was `6e651c7406f2367395b84030d21ad6c65f4daf884aaf166e79552462a7331c9a`.
The paired Agent Server main was `25a4f5283e1d8098050116fdabd1922ae298f7a3f3de14aaac1ba9d3e8dfe669`.
Both browser viewports loaded Canvas build `8456fac0a5cc5166` on the local source-built stack.

| Recipe | Observed behavior | Evidence |
| --- | --- | --- |
| F35.open and F35.resolve-reopen | Four Inbox groups displayed. A synthetic idle conversation moved into Resolved and returned to Idle after reopening. | [Desktop](inbox-resolved-desktop.png), [phone](inbox-resolved-phone.png) |
| F16.quiet-view | The preference survived reload. A scripted terminal turn kept its question and final reply while hiding the tool group on both viewports. | [Desktop](quiet-desktop.png), [phone](quiet-phone.png) |
| F30.intelligent-ui-setup | The Helper panel was shown beneath Intelligent interface. The daily limit was edited and persisted across reload on desktop and phone. | Control CLI recorded the input values and Server settings. |
| F32.archive | The archive action set the Server timestamp and showed the archived state on desktop and phone. The desktop fixture coordinator also showed the notice when opened at phone width. | [Desktop](project-archived-desktop.png), [phone](project-archived-phone.png) |

Map structure, route/component ownership and test IDs passed the corrected static checks.
The maintenance baseline stays at `624d172a72c0ea89f37a25c4b7496d92e1c02a813a43c36b7cd6102948f97903`.
This evidence covers the listed recipes and omits live model behavior and the remaining full-wave cases.
