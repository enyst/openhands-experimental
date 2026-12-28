# Combined release check in a disposable guest

Run after the [stock probe](../README.md#verify-on-a-disposable-network-disabled-linux-vm-only)
in a second, clean Ubuntu VM with no external network adapter. Record the
exact #127 revision, its #126 base and the packaged #83 revision. Use a test
front, disposable signing trust and an empty private native collection.
Never run this procedure on an existing installation. Keep shell tracing,
request logging, screenshots of credentials and interactive debug output off.
Collect booleans, phase names, counts, elapsed times and statuses only.

## Prepare the full service

1. Stage the same host units, root-owned marker, encrypted synthetic unlock
   input, private lab bus, supervised keyring and lab **gate** drop-in as
   the probe run. Omit `oh-box.service.d/lab.conf` and the probe script.
   Use the actual box unit and packaged server with the immutable config,
   public trust and independent test encryption setting from the runbook.
   Include curl, Bash, tmux, Python, the terminal tool and a writable
   /var/lib/oh-agent/work directory owned by the agent in the guest tree.
2. Add a guest-only `oh-egress.service.d/member.conf` with these lines.
   This disables automatic registration and the fixture reference socket.
   The test recipient now also accepts the existing fixed chat route.
   All outbound requests still use the guest's loopback TLS listener.

   ```ini
   [Service]
   Environment=OH_LAB_FULL=1
   ```

3. Verify the effective units with systemd-analyze, reload and start the
   keyring from cold. Check one supervised owner and an unlocked collection.
   Start the gate, route, box and ingress socket in the documented order.
   Check the expected network namespaces, private loopback and agent UID
   membership again. Record the stock startup result before using any
   [emulation adjustment](../README.md#startup-checks).
4. Configure the disposable member front with the guest signing identity,
   same-origin pages and the [entire route set](../README.md#move-the-agent-server-routes-together).
   Keep the guest's other mappings. Use the existing synthetic sign-in
   harness or the front's one-use local writer link. Use a separate read
   member and a scoped application key from the disposable Members screen.
   Do not use a shared session key. Send mutations and upgrades from the
   front's own origin. Keep cookies and transient credentials in the test
   client's memory.

## Register synthetic slots

On the trusted guest side only, have the harness run the following as
oh-lab in /opt/oh/experimental with HOME=/var/lib/oh-lab,
XDG_RUNTIME_DIR=/run/oh-lab-bus and
DBUS_SESSION_BUS_ADDRESS=unix:path=/run/oh-lab-bus/bus. For each slot
capture stdout privately in memory. The CLI emits a reference. Do not put
it into a terminal transcript, command argument, environment or file.
Require a successful exit and the correct slot before proceeding.

```sh
set -eu
test -f /etc/oh-egress-lab-only
test "$(id -un)" = oh-lab
test "$DBUS_SESSION_BUS_ADDRESS" = unix:path=/run/oh-lab-bus/bus
register_fixture() {
  { printf 'fixture-'; /usr/bin/openssl rand -hex 30; } |
    /usr/bin/node front/egress.mjs set "$1"
}
register_fixture GITHUB_TOKEN
register_fixture OPENAI_API_KEY
```

Each registration uses fresh random synthetic input. The trusted recipient
checks authorization against the current native slot, rejects synthetic
values in request bodies and never reflects caller data. Do not add
credential-bearing instrumentation.

## Drive the user path

1. Require anonymous denial at /api/settings and on the conversation
   WebSocket. As a writer, require JSON from /server_info, /ready and
   /api/settings. Confirm the pages still load, any unrelated fixture
   route still reaches its own backend, and read-only access works without
   permitting writes. Check the scoped application key with an allowed
   API read and verify that revocation ends that access.
2. As the writer, save only the GitHub reference through Settings → Secrets
   as GITHUB_TOKEN. Edit its description with Value blank. Verify scope
   `gate:v1`, the changed description and absence of a value in the list.
   No value GET should occur. The API equivalent is PUT /api/settings/secrets
   followed by the same PUT with value `gate:v1:keep`.
3. POST /api/llm/provider-connections using a new display_name, provider
   `openai`, the OpenAI reference as api_key and no base_url. Require 201
   and an ID matching `^ohgate1-[0-9a-f]{32}$`. Follow
   [F20 and F23](https://github.com/enyst/openhands-agent-server/blob/c4e4b62b09c863216bf143848545aee619b11693303532f492a6f5a6040b79bf/docs/protected-credentials.md)
   to validate, save and activate profile `scoped` with that full ID,
   `openai/gpt-4o-mini`, chat mode and streaming disabled.
4. POST /api/agent-profiles/lab with the following body and get the
   profile ID from GET /api/agent-profiles/lab.

   ```json
   {"llm_profile_ref":"scoped","tools":[{"name":"terminal"}],"mcp_server_refs":[],"secret_refs":["GITHUB_TOKEN"]}
   ```

5. Create a conversation through POST /api/conversations, replacing the
   placeholder ID. If asked, approve only the fixed synthetic curl command
   shown in the runbook. The fixture requests that tool for a user turn
   containing `lab-run-terminal`, then returns a static answer.

   ```json
   {
     "agent_profile_id": "<lab profile id>",
     "workspace": {"working_dir": "/var/lib/oh-agent/work"},
     "secrets": {"GITHUB_TOKEN": {"kind": "LookupSecret", "url": "/api/settings/secrets/GITHUB_TOKEN", "scope": "gate:v1"}},
     "initial_message": {"role": "user", "content": [{"type": "text", "text": "lab-run-terminal"}]}
   }
   ```

6. Require 201. Open /sockets/events/{id}?resend_mode=all through the front
   with the writer session. Require 101 and an actual event frame for the
   conversation. Confirm a terminal action, a successful observation with
   login `synthetic`, then `Synthetic answer.` and a successful terminal
   or waiting-for-user state on GET /api/conversations/{id}. Verify gate
   successes for chat and GitHub. A preflight or final answer without a
   successful tool result fails this check.

## Preserve the same running box through the lifecycle

* Use the guest harness to hold one GitHub lease from POST /mint over the
  gate socket in memory. Send its bearer header to GET /github/user.
  Require 200, then leave that individual lease idle for over 15 minutes
  and require 401. A newly minted lease must work. Never print headers.
* Stop only the private keyring unit. Require clean refusal on mint and
  use (401 or 503), and failure of a new protected turn before a terminal
  result. Start the same supervised unit unattended. Check the bus owner
  and unlocked collection again. Require a fresh lease and a new successful
  conversation. Do not launch a second unlock process.
* Stop the gate. Require a failed protected turn and no direct retry.
  Restart the gate with the member drop-in still present. Require 401 for
  the previous live lease and success with a freshly minted one. Repeat
  the signed-in turn without updating the registrations.
* Rotate GitHub via register_fixture. Require refusal of the previous
  lease and reference. A new turn with the old Settings entry must produce
  no successful GitHub observation. Replace the reference in Settings
  and rerun successfully. Rotate OpenAI, require the old profile to fail,
  PATCH its connection with the new reference, reactivate and start a
  successful fresh conversation.
* Revoke at the trusted side with `node front/egress.mjs delete GITHUB_TOKEN`
  and repeat for OPENAI_API_KEY. Require refused mint and use after
  deletion and after another gate restart. Remove the agent-side secret.
* Before deleting the connection, switch active settings to an unlinked
  synthetic profile. POST /api/profiles/lab-cleanup with
  `{"llm":{"model":"openai/gpt-4o-mini"}}` and no key or connection ID.
  POST /api/profiles/lab-cleanup/activate and require `llm_applied: true`.
  Do not send a turn with this profile. Release the remaining references
  in order with DELETE /api/agent-profiles/lab, DELETE /api/profiles/scoped,
  then DELETE /api/llm/provider-connections/{id}. Require 200 for each.
  Deleting the scoped profile alone leaves active settings linked and
  returns 409 on connection deletion.
* Use synthetic assertions over the guest test output, terminal observations,
  HTTP responses, WS frames, model requests, agent-side state and logs.
  Require zero occurrences of the native fixture marker pattern
  `fixture-[0-9a-f]{60}` and no bearer stand-ins or registration strings
  in chat or terminal output. Never dump matching content. A reference in
  the protected store and an ephemeral stand-in in the named command's
  environment are expected. Verify the gate's audit records contain only
  time, action, status and optional slot. Destroy the VM after the check.

Record each skipped or failed phase explicitly. These checks cover the
two fixed routes in this isolated configuration only.
