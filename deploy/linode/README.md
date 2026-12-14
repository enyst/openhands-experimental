# Run OpenHands Experimental on a Linode

On Ubuntu, the owner signs in through Cloudflare Access. The tunnel reaches a private reverse proxy over a Unix socket. The proxy sends pages to Canvas and API/WebSocket traffic to Agent Server. Both services listen on loopback. The public website runs separately.

## Set up a host

- Use two non-root accounts, each with a 0700 home and shell `/usr/sbin/nologin`. `openhands` (home `/var/lib/openhands`) runs Agent Server and everything agents start. `openhands-front` (home `/var/lib/openhands-front`) runs the front, Canvas's static server and the keyring. An agent's shell then can't read the members database, the signing key or the provider secrets, nor see the front's processes. An existing one-user host moves over as in [Split the host into two users](#split-the-host-into-two-users). Install Bash, Git, tmux, the Node/npm versions in Canvas's `package.json`, uv and the operator-pinned Python. Get the hardened units, proxy configuration and verified SSH identity from private operator material.
- Set up a private D-Bus session, Secret Service and `secret-tool` for `openhands-front`. Agent Server needs no keyring. Provision credentials from the operator's native store via protected stdin. Keep values out of commands, env files and logs. After reboot, re-establish the private bus and unlock the collection before starting credential-dependent processes. Check a lookup as the service user with output suppressed. A running daemon alone does not prove unlock. Canvas reads GitHub and Google client secrets from the native keyring at process start when member sign-in is enabled.
- Canvas, as `openhands-front`, starts `node scripts/static-server.mjs --host 127.0.0.1 --port "$CANVAS_PORT" --dir build --disable-telemetry` from its built source. Agent Server, as `openhands`, with `ProtectProc=invisible` in its unit, starts the built venv's `python -m openhands.agent_server --host 127.0.0.1 --port "$AGENT_PORT"` from the service home. Keep the project and conversation worktrees under the configured workspace root for previews.
- Preserve the owner-only Access policy, origin bootstrap, session-key authentication, trust and disabled `backends.add` setting. Member and Guest sign-in stay off.

On a fresh data directory, enable the six Projects-related settings through the authenticated Agent Server API. The keys are `projects`, `ask_user`, `conversation_reactions`, `conversation_mentions`, `message_edits` and `marketplace`. For each key, send `PATCH /api/settings/experimental/{key}` with `{"enabled":true}`. Check the six values with `GET /api/settings/experimental`. These settings persist with the service data. After a restore, check the recovered values.

## Build the reviewed pair

Clone `enyst/openhands-experimental` and `enyst/openhands-agent-server` (the full SDK monorepo). Fetch canonical refs. In an unprivileged shell with a clean home and no provider credentials, set the source paths, full reviewed pins, Python executable and a fresh absolute build path. Venv scripts embed that path.

```bash
set -euo pipefail
mkdir "$BUILD_DIR"
mkdir "$BUILD_DIR/canvas" "$BUILD_DIR/agent"
export_source() {
  local repo=$1 pin=$2 dest=$3
  test "$(git -C "$repo" rev-parse --verify "$pin^{commit}")" = "$pin"
  git -C "$repo" merge-base --is-ancestor "$pin" origin/main
  git -C "$repo" archive "$pin" | tar -x -C "$dest"
}
export_source "$CANVAS_SRC" "$CANVAS_PIN" "$BUILD_DIR/canvas"
export_source "$AGENT_SRC" "$AGENT_PIN" "$BUILD_DIR/agent"

(cd "$BUILD_DIR/canvas" && HUSKY=0 ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci && npm run build)
(cd "$BUILD_DIR/agent" && UV_PROJECT_ENVIRONMENT="$BUILD_DIR/venv" \
  UV_LINK_MODE=copy uv sync --frozen --all-packages --no-dev --no-editable --python "$PYTHON")
test -s "$BUILD_DIR/canvas/build/index.html"
"$BUILD_DIR/venv/bin/python" -I -c 'import openhands.agent_server.api'
```

If the VM lacks the objects, transfer the exact exports from a verified checkout and compare their digests. Record both pins, lockfile digests and build paths. Make the installed builds operator-owned and readable/executable by the service.

## Deploy, check and roll back

1. Identify the live pair from the Canvas process directory and Agent Server interpreter. Review the **full** diff from each live pin, including intervening merges. Build and smoke-test the candidate pair with isolated state and fixtures.
2. Wait for zero running, confirmation-waiting or deleting conversations and no active app, backend or origin connections. Take a consistent encrypted operator backup and record its digest. Retain the old builds and effective units.
3. Add one drop-in per service. Set Canvas's `WorkingDirectory`. Reset Agent Server's `ExecStart=` and supply the same command with the new interpreter. Recheck idle, then switch.

   ```bash
   sudo systemctl daemon-reload
   sudo systemctl restart "$AGENT_UNIT" "$CANVAS_UNIT"
   systemctl is-active "$AGENT_UNIT" "$CANVAS_UNIT"
   curl -fsS "http://127.0.0.1:$AGENT_PORT/ready" >/dev/null
   ```

4. Match both process paths and the served assets to the new builds. Open Canvas through Access, load the configured backend and check that Add Backend is hidden. Expect 200 from the same-origin conversation API, 401 directly without its key, and Access login redirects for the public app and API when signed out.
5. In disposable fixtures, run Bash with a scripted loopback model and check `TMUX_PANE`. Open a known file in a Git worktree conversation. Both global and conversation-scoped archive requests should return 403. Delete the fixtures and record the verified pins.
6. **Roll back on failure.** Remove only this switch's drop-ins or restore their saved predecessors. Reload systemd, restart both services and repeat the same checks against the previous pins. Leave the tunnel and keyring running.

## Turn on member sign-in (future rollout)

Keep Access owner-only while staging this change. Save the current proxy routes, Canvas bootstrap and both units together so the owner can recover the session-key setup.

1. **Put the front in the path.** Run `node front/server.mjs` from the built source as its own service on a new loopback port: `--host 127.0.0.1 --port "$FRONT_PORT" --route "/api=$AGENT_URL" --route "/server_info=$AGENT_URL" --route "/sockets=$AGENT_URL" --default "$CANVAS_URL"`, where `$CANVAS_URL` is the existing keyless static server and every upstream is on loopback (the front refuses anything else). Stage it privately first. Then point the proxy's pages, `/auth/*`, `/api/*`, `/server_info` and `/sockets/*` upgrades at the front, preserving the browser Origin and the upgrade. Set `OH_ALLOWED_HOSTS` to the public host name. Remove shared-key injection from the browser and its proxy path. The front exchanges the member cookie for a short-lived bearer token on HTTP requests and socket upgrades, and keeps `/api` closed while Agent Server accepts a request with no credential.
2. **Configure the front and the providers.** In the front's environment only, set `OH_CANVAS_AUTH=members`, `OH_CANVAS_PUBLIC_URL` to the public HTTPS origin, and `OH_CANVAS_FIRST_MEMBER=github:<numeric-id>` for the first writer. That writer can invite other people from the Members page. The front keeps their memberships and roles in the existing member database across restarts. Guest starts off; a write member can turn it on or off on the Members page. Set `OH_CANVAS_GITHUB_CLIENT_ID` and `OH_CANVAS_GOOGLE_CLIENT_ID`. Register the matching callbacks at `/auth/github/callback` and `/auth/google/callback` on that origin. In the front service user's unlocked D-Bus session, pipe each provider secret from the operator's native store into `node auth/secrets.mjs set github-client-secret` or `set google-client-secret`. Select `OH_CANVAS_SECRET_STORE=keychain` and verify native storage with `node auth/secrets.mjs status`. Start the front and check that `/auth/config` lists both providers and `guest: false`.
3. **Configure Agent Server trust and auditing.** From the front's `/auth/jwks.json`, pin the public JWK and its `kid` in an unused `OH_AUTH_PUBLIC_KEYS_<index>_` entry. Set `PUBLIC_KEY` to the single JWK as JSON, `KID` to its ID, `ISSUER` to the exact public origin, and `AUDIENCE=agent-server`. Leave `SCOPES_*` unset: the Agent Server admits write (`api`) and read (`api:read`) tokens by default ([#19](https://github.com/enyst/openhands-agent-server/pull/19)); remove any `SCOPES_*` lines an earlier setup added, but only once the Agent Server runs #19. Restart Agent Server. From then on it logs every write to `auth_log.jsonl` in its state folder (`/var/lib/openhands/.openhands`); there is nothing to configure. Deploy this with an Agent Server that has no `OH_WRITE_LOG_PATH` setting ([#16](https://github.com/enyst/openhands-agent-server/pull/16)); an older one refuses to start without it. If an older build already kept a log, append it first with `cat "$OH_WRITE_LOG_PATH" >> /var/lib/openhands/.openhands/auth_log.jsonl`. To roll back, append the new file to the old one and set `OH_WRITE_LOG_PATH` again for the older Server.
4. **Verify before admitting members.** Through the intended proxy, check that a writer can open a conversation, receive socket events and perform a write that appears in the write log with the member's name. Before admitting readers, use a reviewed server build that keeps idle conversations asleep on read. Verify ordinary reads and a 403 for writes with an isolated read-member fixture. Verify signed-out denial. Once the operator approves admission, widen Cloudflare Access only to the intended identities and admit them in Canvas with the agreed roles. If checks fail, restore owner-only Access first, then the saved routes, bootstrap and units. [Reader-role fix](https://github.com/enyst/openhands-agent-server/pull/11)

## Split the host into two users

On a one-user host, an agent's shell runs as the same user as the front, so it can read the members database, the token signing key and the provider secrets in the keyring. This moves the front, Canvas's static server and the keyring to a second user, `openhands-front`. Agent Server and everything agents start stay with `openhands`, and Agent Server's unit gets `ProtectProc=invisible`, so its processes can't see other users' processes. No code changes: the two sides talk only over loopback, and Agent Server needs only the front's public key, which does not change. Members stay signed in.

What moves:

- The front's state folder, `members.sqlite` (with `-wal` and `-shm`) and `audit.jsonl`. By default it is `/var/lib/openhands/.openhands/agent-canvas`, inside Agent Server's own state folder. If `OH_CANVAS_AUTH_STATE_DIR` names another folder, move that one, then drop the variable, because the new home's default is right.
- Three keyring entries, service `openhands-agent-canvas`: `canvas-auth-github-client-secret`, `canvas-auth-google-client-secret` and `canvas-auth-signing-key`.
- The front's and Canvas's units, and the keyring bootstrap, which now runs as `openhands-front`.

Never start the front between the stop and the move. With an empty state folder it makes a new signing key and a new member list, and Agent Server then refuses every member.

1. **Prepare.** Wait until the host is idle and take a backup, as in deploy steps 1 and 2. Save the front's, Canvas's and Agent Server's effective units (`systemctl cat`). Create the user:

   ```bash
   sudo useradd --system --home-dir /var/lib/openhands-front --create-home --shell /usr/sbin/nologin openhands-front
   sudo chmod 0700 /var/lib/openhands-front
   ```

   Repeat the private keyring bootstrap from [Set up a host](#set-up-a-host) for `openhands-front`, with its own unlock secret from the operator's native store. Note its bus address as `FRONT_BUS` and the old one as `AGENT_BUS`.

2. **Stop the front and Canvas.** Agent Server can keep running. `sudo systemctl stop "$FRONT_UNIT" "$CANVAS_UNIT"`.

3. **Move the state folder and copy the keyring entries.** Values go through a pipe only, never a file, an argument or the screen.

   ```bash
   set -euo pipefail
   old=/var/lib/openhands/.openhands/agent-canvas
   new=/var/lib/openhands-front/.openhands/agent-canvas
   sudo install -d -o openhands-front -g openhands-front -m 0700 /var/lib/openhands-front/.openhands
   sudo test ! -e "$new"
   sudo mv -T "$old" "$new"
   sudo chown -R openhands-front:openhands-front "$new"
   for account in canvas-auth-github-client-secret canvas-auth-google-client-secret canvas-auth-signing-key; do
     sudo runuser -u openhands -- env DBUS_SESSION_BUS_ADDRESS="$AGENT_BUS" \
       secret-tool lookup service openhands-agent-canvas account "$account" |
     sudo runuser -u openhands-front -- env DBUS_SESSION_BUS_ADDRESS="$FRONT_BUS" \
       secret-tool store --label="OpenHands Agent Canvas" service openhands-agent-canvas account "$account"
   done
   ```

   As `openhands-front`, with `DBUS_SESSION_BUS_ADDRESS="$FRONT_BUS"`, `node auth/secrets.mjs status` from the built source should name all three entries `stored`.

4. **Change the units.** One drop-in each, for example `two-users.conf`. Keep secrets out of `Environment=` lines, because `systemctl show` prints them to any user.

   ```ini
   # front unit and Canvas unit
   [Service]
   User=openhands-front
   Group=openhands-front
   ```

   The front's drop-in also sets `Environment=DBUS_SESSION_BUS_ADDRESS=<FRONT_BUS>` in place of the old address, and orders the front after the new keyring bootstrap. Any `ReadWritePaths=` or `StateDirectory=` that names `/var/lib/openhands` in these two units moves to `/var/lib/openhands-front`. Take `DBUS_SESSION_BUS_ADDRESS` out of Agent Server's environment.

   ```ini
   # Agent Server unit
   [Service]
   ProtectProc=invisible
   ```

5. **Restart and check.** `sudo systemctl daemon-reload`, restart Agent Server, then start Canvas and the front. The `kid` in `curl -s "http://127.0.0.1:$FRONT_PORT/auth/jwks.json"` must equal Agent Server's `OH_AUTH_PUBLIC_KEYS_<index>_KID`. A member who was signed in before still is. They can open a conversation, receive socket events and make a write that appears in `auth_log.jsonl` with their name. Then run the checks below, from inside Agent Server's own namespace. Nothing should print `FAIL`.

   ```bash
   pid=$(systemctl show -p MainPID --value "$AGENT_UNIT")
   as_agent() { sudo nsenter -t "$pid" -m setpriv --reuid=openhands --regid=openhands --init-groups \
     env -i HOME=/var/lib/openhands PATH=/usr/bin:/bin "$@"; }
   as_agent ps -eo user= | sort -u                      # only: openhands
   as_agent test -r /var/lib/openhands-front && echo FAIL
   as_agent test -e /var/lib/openhands/.openhands/agent-canvas && echo FAIL
   for account in canvas-auth-github-client-secret canvas-auth-signing-key; do
     as_agent env DBUS_SESSION_BUS_ADDRESS="$FRONT_BUS" secret-tool lookup \
       service openhands-agent-canvas account "$account" >/dev/null 2>&1 && echo "FAIL $account"
   done
   ```

   A write member can repeat the first line in a conversation's terminal.

6. **Clear the old entries.** Once the checks pass, remove the three entries from `openhands`'s keyring with `secret-tool clear service openhands-agent-canvas account <account>`. Then `secret-tool search --all service openhands-agent-canvas` as `openhands` prints nothing. If that keyring holds nothing else, retire its bootstrap.

**Roll back.** Stop the front and Canvas. If step 6 ran, copy the three entries back with the loop in step 3, users and buses swapped. Move the folder back with `sudo mv -T "$new" "$old"` and `sudo chown -R openhands:openhands "$old"`. Remove the drop-ins, `daemon-reload`, and restart Agent Server, Canvas and the front. The signing key and sessions are the same ones, so nobody signs in again.

**Rehearsal, 14 December 2026.** On Ubuntu 24.04 without systemd, from `main` of both repositories, with the provider stand-in: a one-user host with member sign-in, where the agent user could read the keyring entries, the members database and the front's environment. Then this migration, the checks above (also run as a real Agent Server bash command, sent by a signed-in writer through the front), a rollback, and the migration again. The signing key, the member list and an existing session survived each move. A browser sign-in, member reads and writes, the write log and a member socket worked with the two users. D-Bus also refused the agent user when the front's bus socket was reachable. Not exercised: systemd itself (drop-ins, `daemon-reload`, `MainPID`; `ProtectProc=invisible` was stood in by a private `/proc` mounted `hidepid=invisible`, which is what systemd mounts), the host's own keyring bootstrap and its unlock after reboot, the private reverse proxy and the tunnel, and real OAuth providers.

## Restore from encrypted private R2 backup — rehearsal pending

Preserve conversations, events, settings, databases, workspace files, unpublished Git work and the encrypted native keyring. Include the pin manifest and private unit/route configuration. Stop writers for the snapshot or take database-aware backups. Clean clones, packages, builds and venvs are rebuildable. For the planned R2 workflow, encrypt to the operator’s public recipient before upload. Copy only ciphertext to a versioned object in a private bucket with bucket-scoped credentials supplied by the operator’s native-store integration. Keep its checksum and recovery identity off-host.

1. On a replacement host, recreate the service identity and layout. Keep services stopped and the tunnel closed.
2. On the operator Mac, select the exact private R2 object, authenticated R2 remote, independent ciphertext checksum and matching recovery identity. For a gzip tar archive encrypted to a native-store age identity, download to a fresh archive path and verify its checksum first.

   ```bash
   set -euo pipefail
   umask 077
   rclone copyto "$R2_OBJECT" "$ARCHIVE"
   printf '%s  %s\n' "$EXPECTED_SHA256" "$ARCHIVE" | shasum -a 256 -c -
   ```

   Inspect the trusted archive paths privately. Stream recovery into a new operator-only directory over the pinned SSH connection. The remote operator needs permission to preserve ownership and metadata.

   ```bash
   set -euo pipefail
   security find-generic-password -s "$RECOVERY_SERVICE" -a "$RECOVERY_ACCOUNT" -w |
     age --decrypt -i - "$ARCHIVE" |
     ssh -o StrictHostKeyChecking=yes "$VERIFIED_REPLACEMENT" \
       'umask 077 && stage=$(mktemp -d "$HOME/restore.XXXXXXXX") && tar --numeric-owner --acls --xattrs -xzpf - -C "$stage" && echo "$stage"'
   ```

3. Check database integrity and file ownership. Move existing state aside, install recovered state, unlock the collection and rebuild the recorded pair. Open a known conversation and preview, and verify a credential through normal use. Reconnect the protected route after the local checks pass.

**Verification, 9 December 2026.** The native pair was built from both locks and switched on the pilot. Owner access, anonymous denial, the terminal and worktree fixtures were checked. Two cold starts completed GitHub and Google sign-in against isolated provider stand-ins using a separate Linux keyring. Live member OAuth, a host reboot, rollback of this pair and a replacement-host restore from R2 remain untested.
