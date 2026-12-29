# Experimental Verify nightly · 2026-12-29

The F33 map expected the old sign-in heading. Canvas PR #123 introduced the Experimental lab heading, browser title and introduction. The verifier now checks what the page displays and checks for horizontal overflow at both viewport sizes. The provider and Guest assertions still apply when the corresponding fixtures are configured.

| Runtime input | Pin |
| --- | --- |
| Canvas main and tested source | `c0a92bf42de3604cf0454a7951b53faff5d29c35842c7d07407b34a78a1f36b8` |
| Server and SDK main and tested source | `cca8bf29627a6dc963632fb784fc8ce1de2826031e0b0795bccaf547b07305fe` |
| Canvas browser build marker | `175518ae50345e85` |

The isolated stack used source-built Server and SDK 1.67.0. The browser loaded the paired build before sign-out. The front sent both signed-out visits to `/auth/sign-in?return_to=%2Fsettings%2Fmembers`. Desktop (1440×1000) and phone (390×844) independently showed the Experimental title, heading, lab introduction and no-provider message, with zero horizontal overflow and zero uncaught page errors. Both recorded the expected signed-out `GET /auth/me` 401.

[Desktop capture](sign-in-desktop.png) · [Phone capture](sign-in-phone.png) · [Browser assertions](sign-in-observations.json)

`control-openhands map check`, `map coverage`, `map testids` and `git diff --check` passed. The sign-in provider stand-in needs a disposable GNOME keyring and `secret-tool`. Those dependencies were unavailable, so the provider and Guest paths remain unverified in this run. Full coverage also needs Automation, approved model and ACP fixtures, and the protected-credential environments. The December 8 maintenance baseline stays in place. There is no dependency PR.
