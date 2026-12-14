# F35 — Conversation inbox

The sidebar can group conversations by attention when **Inbox** is enabled
in Settings → Experimental. Users can open a conversation from its group.
A write member can mark an idle conversation resolved and reopen it later.

Source: `src/components/features/inbox/`, `src/components/features/conversation-attention/`, `src/components/features/sidebar/sidebar-conversation-list.tsx`, `src/hooks/query/use-inbox.ts`, `src/api/inbox-service/`

Server: F42.

## Sub-features

- `F35.open`: on a paired server with **Inbox** enabled, the sidebar shows Needs you, Working, Idle and Resolved with counts. An unrun conversation appears in Idle. On a phone the same groups appear in the sidebar drawer.
- `F35.resolve-reopen`: resolving an idle conversation moves it from Idle into Resolved. Reopening it returns it to Idle. Both controls are available from the phone drawer.

## How to get to it (user POV)

- Settings → Experimental → Inbox, then the conversation list in the sidebar.
- On a phone, open the navigation drawer using the menu button.

## Driving it with control-openhands
Preconditions:


- Start a paired local run. Arrange an idle conversation named `Nightly Verify Inbox Fixture` with the Server CLI's `conversation start --placeholder-agent --no-run --no-autotitle --tools none --title 'Nightly Verify Inbox Fixture'` against that same server. Enable `inbox` using `api PATCH /api/settings/experimental/inbox --data '{"enabled":true}' --write`.
Bullets:

- **Groups (`F35.open`).** Go to `/conversations`. At desktop width use `testid=inbox-panel`; at phone width click `testid=sidebar-mobile-menu-toggle` and scope the panel to `testid=sidebar-mobile-drawer >> testid=inbox-panel`. The panel contains the `inbox-group-needs_you`, `inbox-group-working`, `inbox-group-idle` and `inbox-group-resolved` regions. In Idle, wait for `testid=inbox-conversation >> has-text=Nightly Verify Inbox Fixture`. Capture the panel separately at each viewport.
- **Resolve and reopen (`F35.resolve-reopen`).** In the same panel scope, hover the fixture row in Idle and click its `testid=inbox-resolve` button. Wait for the row to detach from Idle. Open `testid=inbox-group-resolved-toggle` if its `aria-expanded` attribute is false. Wait for the fixture in Resolved, then hover it and click its `testid=inbox-reopen` button. The fixture returns to Idle. Capture the resolved and reopened states on both viewports.

## Gotchas

- The browser keeps each group's open state. Resolved starts collapsed.
- Phone locators need the drawer scope because the desktop sidebar can still be in the DOM.
- Needs you and automatic resolution require separate evidence for the server's judge (Server F42). The idle fixture proves manual movement only.
