# Experimental Verify nightly · 2026-12-30

The direct Members recipe now starts with an empty browser profile at each viewport. This checks the first-visit path from [Canvas #56](https://github.com/enyst/openhands-experimental/issues/56), before the browser has a stored backend to fall back on.

| Runtime input | Pin |
| --- | --- |
| Exact Canvas base at publication | `2de262f90daa489e10d10f0b755e9d6578a5e7b40db7676ec304af181350fbb4` |
| Canvas source tested | `60c5ef0af784879a6e5b02b146f1292e94c4b71c79d9ffd8b125b698323081bc` |
| Paired Server and SDK source | `c26500d3b4bcd2a3222ca68afee1148f7ca7d9745cf63c8455de03898b92614d` |
| Loaded Canvas build | `cd5f24b3a8c8fdb3` |

An isolated Canvas used editable Server and SDK 1.67.0 from the pinned checkout and passed the compatibility check against Canvas minimum 1.64.0. The sign-in stand-in used its own disposable keyring. A synthetic GitHub writer enabled Guest. A fresh browser at **1440 × 1000** and a separate fresh browser at **390 × 844** each opened the direct Members link, signed in as Guest and returned to the read-only page. Both showed the Guest row marked You and Read, confirmed the loaded build and had zero uncaught page errors.

[Desktop capture](guest-desktop.png) · [Phone capture](guest-phone.png) · [Browser assertions and recipe results](guest-checks.json)

Canvas main advanced after testing to record the merged Server verifier commit `c20f0783bd85f12c9269c7cf760adef222bb113d22fa8253f194d1c6b2d7dcad` in `config/defaults.json`. The Server merge contains verifier maps and dated evidence. The Guest replay launched the Server directly from its pinned source checkout.

The local React Router build command timed out twice while prerendering. A loopback preview confirmed the generated page before a retry with a 60-second build-tool deadline. The original build tool file was restored. The runtime compatibility check, Canvas map check against the paired Server map, route coverage and strict test-ID audit passed.

The December 8 maintenance baseline stays at `624d172a72c0ea89f37a25c4b7496d92e1c02a813a43c36b7cd6102948f97903`. The delta reached 35 of 37 Canvas families. The full maintenance sweep and remaining issue-closure checks are outstanding, including Automation, approved model and ACP entry points, and protected-runtime coverage. There is no dependency PR.
