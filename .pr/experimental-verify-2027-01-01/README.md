# Experimental Verify nightly · 2027-01-01

The daily `F26.paired-boot` recipe now gives an executable launch command for the locked Server checkout. The first run used `--sdk-path` and rendered signed-in Home, but the Server identified its build as `unknown`. The second run used the same pinned Server source through `--server-command` and set the resolved source identity in the launched process. Both Agent Server and SDK imports resolved into that checkout.

| Runtime input | Pin |
| --- | --- |
| Canvas main and source | `616cd49603fcc515e8556f64c8a6bde9cc384be06f522523c43854262c9ca81f` |
| Server and SDK source | `40c46279a938109fddad637bd541b84f6af0df264dc6ff4d454701b2355cd744` |
| Canvas build loaded in both viewports | `de74265e919f470b` |

The isolated stack used disposable local state and a one-time local sign-in link. Ordinary doctor passed before sign-in. Strict doctor exited 3 while signed out and passed after sign-in and onboarding at **1440 × 1000** and **390 × 844**. Both viewports loaded JavaScript assets present in the stamped build. Server 1.67.0 reported the exact paired commit and met the 1.64.0 minimum. Both viewports reported zero uncaught page errors. The evidence records the expected 404s from the unavailable automation service.

[Desktop capture](desktop.png) · [Phone capture](phone.png) · [Boot results](paired-boot.json)

Cross-repository map validation, route coverage, and the strict test-ID audit passed. The December 8 maintenance baseline remains in place. The bootstrap delta touches 35 of 37 Canvas families and the full replay is incomplete. Live-provider conversations, automation, protected runtimes, and remaining linked-issue replays require further coverage. This change has no dependency PR.

The recipe requires the expected full Server commit, a clean checkout, and a successful locked sync before calling launch. Shell fixtures exercised the clean case and confirmed that a wrong revision, failed revision lookup, dirty checkout, failed status check, and failed dependency sync all prevent launch. A fresh stack started from the exact guarded recipe passed doctor and reported the paired Server SHA. [Launch guard results](launch-guard.json)
