# Run OpenHands Experimental on a Linode

On Ubuntu, the owner signs in through Cloudflare Access. The tunnel reaches a private reverse proxy over a Unix socket. The proxy sends pages to Canvas and API/WebSocket traffic to Agent Server. Both services listen on loopback. The public website runs separately.

## Set up a host

- Use two non-root accounts, each with a 0700 home and shell `/usr/sbin/nologin`. `openhands` (home `/var/lib/openhands`) runs Agent Server and everything agents start. `openhands-front` (home `/var/lib/openhands-front`) runs the front, Canvas's static server and the keyring. An agent's shell then can't read the members database, the signing key or the provider secrets, nor see the front's processes. An existing one-user host moves over as in [Split the host into two users](#split-the-host-into-two-users). Install Bash, Git, tmux, the Node/npm versions in Canvas's `package.json`, uv and the operator-pinned Python. Get the hardened units, proxy configuration and verified SSH identity from private operator material.
- Set up a private D-Bus session, Secret Service and `secret-tool` for `openhands-front`. Agent Server needs no keyring. Provision credentials from the operator's native store via protected stdin. Keep values out of commands, env files and logs. Wire the private bus, unlock and front startup together as described in the split procedure below. Check the required unlocked item metadata before starting the front. Canvas reads GitHub and Google client secrets from the native keyring at process start when member sign-in is enabled.
- Canvas, as `openhands-front`, starts `node scripts/static-server.mjs --host 127.0.0.1 --port "$CANVAS_PORT" --dir build --disable-telemetry` from its built source. Agent Server, as `openhands`, with `ProtectProc=invisible` in its unit, starts the built venv's `python -m openhands.agent_server --host 127.0.0.1 --port "$AGENT_PORT"` from the service home. Keep the project and conversation worktrees under the configured workspace root for previews.
- Preserve the owner-only Access policy, origin bootstrap, session-key authentication, trust and disabled `backends.add` setting. Preserve the existing member sign-in and Guest policy on an installed host.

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
test "$(cat "$BUILD_DIR/canvas/config/canvas-revision.txt")" = "$CANVAS_PIN"
test -s "$BUILD_DIR/canvas/build/index.html"
"$BUILD_DIR/venv/bin/python" -I -c 'import openhands.agent_server.api'
```

If the VM lacks the objects, transfer the exact exports from a verified checkout and compare their digests. Record both pins, lockfile digests and build paths. Make the installed builds operator-owned and readable/executable by the service.

### Source revisions in Settings

Git archive stamps the Canvas commit into the bundle via `export-subst`. Use the untouched export. A clean Git production build can also identify its commit. Development, dirty, library and unstamped builds report no Canvas revision. Set the Agent Server unit’s `OPENHANDS_BUILD_GIT_SHA` to the actual verified full `AGENT_PIN` for that installed venv. Switch or restore it with the venv on deployment or rollback. Leave it unset for unverified or modified builds. Confirm the authenticated same-origin `/server_info` returns the expected `build_git_sha`. Keep the package version for compatibility.

Open Settings → Agent Canvas and compare the linked running revisions to the recorded pair. Canvas’s configured Server pin is a separate reference. Only a verified descendant on Canvas main shows a sidebar update. Server main is informational. Review the pair and use the maintenance procedure below for changes. The browser reads public commit metadata from `api.github.com` without credentials, caching results for 15 minutes. A blocked request or missing revision leaves the comparison unavailable and does not affect sign-in.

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
2. **Configure the front and the providers.** In the front's environment only, set `OH_CANVAS_PUBLIC_URL` to the public HTTPS origin, and `OH_CANVAS_FIRST_MEMBER=github:<numeric-id>` for the first writer. That writer can invite other people from the Members page. The front keeps their memberships and roles in the existing member database across restarts. Guest starts off; a write member can turn it on or off on the Members page. Set `OH_CANVAS_GITHUB_CLIENT_ID` and `OH_CANVAS_GOOGLE_CLIENT_ID`. Register the matching callbacks at `/auth/github/callback` and `/auth/google/callback` on that origin. In the front service user's unlocked D-Bus session, pipe each provider secret from the operator's native store into `node auth/secrets.mjs set github-client-secret` or `set google-client-secret`. Select `OH_CANVAS_SECRET_STORE=keychain` and verify native storage with `node auth/secrets.mjs status`. Start the front and check that `/auth/config` lists both providers and `guest: false`. Optional, the exit filter for readers (`auth/exit-filter.mjs`): turning it on **sends every agent-server answer and socket event meant for a read member, Guest or read agent to Cloudflare Workers AI**, including answers the filter then holds back (that is, any secret it catches). Only writers' traffic stays on the host. To provision Clef-flash, store the same way `set exit-filter-url` with `https://api.cloudflare.com/client/v4/accounts/<account id>/ai/run/@cf/cloudflare/clef-flash` (the front accepts only that HTTPS host, or a model on this machine) and `set exit-filter-token` with a Workers AI API token. Restart the front after provisioning. On a fresh host the check starts off. A Writer enables it under Settings → Application → Reader response check · Clef-flash. Hosts already provisioned at first startup retain their active check. The members database remembers subsequent choices. Changes apply immediately to new requests and disconnect reader sockets for reconnection. Active means enabled with local configuration, without probing Cloudflare. The browser never receives the keyring entries. Clef is an optional second check. Authorization and deterministic redaction run independently. A secret score of 0.5 or higher withholds the HTTP answer (503) or closes the reader socket (1008). Large pages include both the items and the remaining page fields in the check. A flagged chunk takes precedence over a failed chunk. Incomplete checks count as unavailable. If Clef times out, gives no valid answer or reaches capacity, the front relays the already permitted status, body and ordered events. This means a secret missed by deterministic rules can reach a reader during an outage. Writers skip Clef. Token deltas remain suppressed and the front still withholds oversized or encoded text responses.

   The front permits eight simultaneous model calls. All pieces of one HTTP response or socket batch share a three-second deadline. At expiry the front stops starting calls and cancels outstanding ones. A completed positive verdict still holds the result. Otherwise the check is unavailable and the authorized result passes through. Each serialized model state is limited to 16 KiB of UTF-8 to leave room for the question and framing. Cloudflare documents a 24,576-token context for Clef-flash and possible truncation. The byte limit cannot guarantee full token coverage. The front limits checked HTTP bodies to 2,000,000 bytes, decision responses to 16 KiB and socket queues to 4,000,000 bytes and 4,096 waiting frames. An ordinary upstream close drains pending events. The front pauses the upstream while checking and closes an over-limit socket.

   In `audit.jsonl`, look for `exit_filter.allow`, `exit_filter.held` and `exit_filter.unavailable`. Each outcome emits at most ten records per minute per process. Routine allows sample the first and then every hundredth decision. These rate limits do not rotate or expire existing audit records. Records include a generated request or connection ID, member or agent ID where applicable, transport, latency, coarse size, known field categories, and a verdict and score or error category when available. Guest is a shared scope without an IP address. The log omits paths, payloads, header values and provider messages. Use synthetic fixtures for diagnosis.
3. **Configure Agent Server trust and auditing.** From the front's `/auth/jwks.json`, pin the public JWK and its `kid` in an unused `OH_AUTH_PUBLIC_KEYS_<index>_` entry. Set `PUBLIC_KEY` to the single JWK as JSON, `KID` to its ID, `ISSUER` to the exact public origin, and `AUDIENCE=agent-server`. Leave `SCOPES_*` unset: the Agent Server admits write (`api`) and read (`api:read`) tokens by default ([#19](https://github.com/enyst/openhands-agent-server/pull/19)); remove any `SCOPES_*` lines an earlier setup added, but only once the Agent Server runs #19. Restart Agent Server. From then on it logs every write to `auth_log.jsonl` in its state folder (`/var/lib/openhands/.openhands`); there is nothing to configure. Deploy this with an Agent Server that has no `OH_WRITE_LOG_PATH` setting ([#16](https://github.com/enyst/openhands-agent-server/pull/16)); an older one refuses to start without it. If an older build already kept a log, append it first with `cat "$OH_WRITE_LOG_PATH" >> /var/lib/openhands/.openhands/auth_log.jsonl`. To roll back, append the new file to the old one and set `OH_WRITE_LOG_PATH` again for the older Server.
4. **Retire the shared session key.** Member sign-in has no shared key: people sign in, agents use keys. First check the Agent Server's environment for `OH_SECRET_KEY`. Without it, the Agent Server encrypts saved secrets with the session key (`SESSION_API_KEY` or `OH_SESSION_API_KEYS_0`), and removing that key makes them unreadable. If it is unset, set `OH_SECRET_KEY` to the current session key's value before anything else, restart, and check that a saved secret still reads. Then remove `SESSION_API_KEY`, `LOCAL_BACKEND_API_KEY` and every `OH_SESSION_API_KEYS_*` from the Agent Server, Canvas and front units. Also remove the proxy's `X-Session-API-Key` injection and the Canvas key bootstrap. Check that no browser build was made with `VITE_SESSION_API_KEY`; a build now refuses it. The Agent Server refuses to start with a session key, or without `OH_SECRET_KEY`, while it trusts member tokens, and the front exits if the pages it serves carry a key. Older launchers seeded the key into Settings → Secrets as `OPENHANDS_AUTOMATION_API_KEY`, so delete that secret too. No automation service runs with member sign-in. Once a writer is signed in, they make each agent a member with its own key (read or write) under Agent keys on the Members page and hand the key over; disabling the agent there revokes it. Agents send the key only as `Authorization: Bearer` (the SDK does so for `ohk_` keys), and open Canvas in a browser through `POST /auth/key-session`. The old key now gets `401` at the front.
5. **Verify before admitting members.** Through the intended proxy, check that a writer can open a conversation, receive socket events and perform a write that appears in the write log with the member's name. Before admitting readers, use a reviewed server build that keeps idle conversations asleep on read. Verify ordinary reads and a 403 for writes with an isolated read-member fixture. Verify signed-out denial. Once the operator approves admission, widen Cloudflare Access only to the intended identities and admit them in Canvas with the agreed roles. If checks fail, restore owner-only Access first, then the saved routes, bootstrap and units. [Reader-role fix](https://github.com/enyst/openhands-agent-server/pull/11)

## Optional Turnstile for new Guest sessions

1. Stage the reviewed Canvas build behind the existing Access policy. Record the current front pin, unit overrides, issuer, provider list and Guest flag from `/auth/config`. Keep the Members setting unchanged. Reuse the existing widget. Confirm its account, public site key and allowed domains with the operator. The widget must already cover the exact hostname of the front's `OH_CANVAS_PUBLIC_URL` (the issuer, without scheme, path or port). Stop on a mismatch. Do not create, rotate or edit the widget. Allow browser script and frame loads from `https://challenges.cloudflare.com` on the sign-in page and front HTTPS egress to that host. Keep any additional proxy CSP compatible.
2. As `openhands-front` in the front's unlocked private D-Bus session, select `OH_CANVAS_SECRET_STORE=keychain`. From the reviewed build, pipe the matching widget secret from the operator's native store directly to `node auth/secrets.mjs set turnstile-secret` on protected stdin with tracing off. Run `node auth/secrets.mjs status` and check for one unlocked `canvas-auth-turnstile-secret` item. Include this item when moving the collection. Never put the secret in a file, argv, environment, build or page.
3. Set only the public key in the front unit drop-in as `Environment=OH_CANVAS_TURNSTILE_SITE_KEY=<public-site-key>` under `[Service]`. The nonempty site key enables enforcement. Run `sudo systemctl daemon-reload` then `sudo systemctl restart "$FRONT_UNIT"` after draining. A missing secret or failed three-second verification blocks new Guest sessions. OAuth, agent keys and existing sessions do not use Turnstile.
4. Compare the issuer, providers and Guest flag with preflight. Check member sign-in and an existing session. If Guest was off, expect no Guest button and use an isolated Guest-enabled host for the remaining check. Signed out, navigate to `/settings/members`. Expect no widget request until **Look around as guest**. Complete the challenge and confirm the return path and read-only Guest role. In a separate browser block the widget script locally, choose Guest and expect a retry message with member sign-in available. Unblock and retry. Keep cookies, proofs and request bodies out of logs.
5. For rollback, restrict access first. Restore the previous front drop-in and pin, reload systemd and restart the front as above. Removing the site key restores the previous unchallenged Guest flow wherever Guest is enabled. Recheck sign-in and Guest state before restoring traffic.

The sign-in page loads the widget only after Guest selection and posts its proof as `cf-turnstile-response` with the original `return_to`. Failed submissions reset the widget before the next attempt. The front still limits `POST /auth/guest` to 20 attempts per client per 10 minutes before Siteverify. Only trusted local proxy processes should reach the loopback front. Ensure the tunnel and proxy supply the original Cloudflare-controlled `CF-Connecting-IP` and overwrite any client-supplied value. No additional rate rule is required by this change.

[Siteverify](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/) gets the secret and widget response only. We omit optional `remoteip` to avoid forwarding a visitor address again or relying on proxy attribution for verification. The browser still contacts Cloudflare. The front matches the public hostname and `guest` action. Since duplicate detection can lag, the members database admits each successful token digest once and prunes expired digests on subsequent claims after five minutes. Fronts using separate databases do not share this protection.

## Split the host into two users

Keep Agent Server, its child processes, workspace, SDK provider credentials and persistence on `openhands`. Move the member front, static pages and the front's private Secret Service to `openhands-front`. The proxy and tunnel keep their existing private endpoints. Treat the account change and any paired build switch as one maintenance window. Keep both original builds available at their installed paths. Use the encrypted recovery material agreed for this deployment.

### Before stopping a service

1. Identify `FRONT_UNIT` by its running `front/server.mjs`, `PAGES_UNIT` by `scripts/static-server.mjs`, and `AGENT_UNIT` by the installed interpreter. Record the live pins, paths, unit and drop-in filenames, dependency edges, service users, groups, homes and sandbox paths. Retain the exact original unit files privately with their permissions and the established recovery procedure for the old collection. Use selected systemd properties. An unrestricted unit or environment dump can contain credentials.
2. Find the state directory **actually open** in the front process. As root in Bash with `set -euo pipefail`, run the following before quiescing it. `old` is also the rollback destination. A non-default path is valid.

   ```bash
   pid=$(systemctl show -p MainPID --value "$FRONT_UNIT")
   old=$(python3 - "$pid" <<'PYFD'
   import os, sys
   from pathlib import Path

   proc = Path("/proc") / str(int(sys.argv[1]))
   opened = set()
   for fd in (proc / "fd").iterdir():
       try:
           path = Path(os.readlink(fd))
       except FileNotFoundError:
           continue
       if path.name == "members.sqlite" and path.is_absolute() and path.is_file():
           if os.path.samefile(fd, path):
               opened.add(path.parent)
   if len(opened) != 1:
       sys.exit("Cannot identify a unique open members database")
   print(opened.pop())
   PYFD
   )
   ```

   Cross-check that inode against the resolved `OH_CANVAS_AUTH_STATE_DIR`, then `OH_CANVAS_SAFE_STATE_DIR`, then the front's effective `HOME/.openhands/agent-canvas`, in precedence order. Inspect only these path fields. Resolve any relative setting against the running working directory. Require a dedicated real directory, a regular single-link database, the expected owner and no symlinks, external hard links or nested mounts in the state tree. Include its audit file and all SQLite sidecars. Record directory/database device and inode, existing permissions and aggregate member, role, Guest and unexpired-session counts privately. Allow for session expiry when comparing counts.
3. Compare the enabled provider names from the live front's `/auth/config` with the configured nonempty GitHub/Google client-ID **names** and the operator's intended set. Resolve discrepancies first. Record public issuer, audience and the complete pinned public JWK, including key material and `kid`, and the existing Guest flag. Confirm that the front uses the native signer and has no effective signing-key override by checking presence only. Make a Bash array `providers=(github)` for a GitHub-only host. Add `google` only when configured and working. Build the required item list:

   ```bash
   accounts=(canvas-auth-signing-key)
   # When Turnstile is enabled, also include canvas-auth-turnstile-secret.
   for provider in "${providers[@]}"; do
     case "$provider" in
       github|google) accounts+=("canvas-auth-${provider}-client-secret") ;;
       *) exit 1 ;;
     esac
   done
   ```

   Query Secret Service on each private bus **as that bus's owner**. The following helper checks only the counts of unlocked and locked object paths. Use it for each required account on the old bus with `1 0` before any stop or move. A missing optional provider needs no entry. Fail on a missing, locked or duplicate required item, a transport error or an unexpected reply.

   ```bash
   item_counts() {
     local user=$1 bus=$2 account=$3 unlocked=$4 locked=$5
     runuser -u "$user" -- busctl --address="$bus" --json=short call \
       org.freedesktop.secrets /org/freedesktop/secrets org.freedesktop.Secret.Service \
       SearchItems 'a{ss}' 2 service openhands-agent-canvas account "$account" |
       jq -e --argjson expected "[$unlocked,$locked]" \
         '.type == "aoao" and (.data | type == "array" and all(.[]; type == "array"))
          and (.data | map(length)) == $expected' >/dev/null
   }
   for account in "${accounts[@]}"; do
     item_counts openhands "$OLD_BUS" "$account" 1 0
   done
   ```

4. Prepare a nologin `openhands-front` UID and group with its own 0700 home. Use a separate 0700 runtime directory for its D-Bus socket and keyring control socket. Run one supervised private bus and one foreground Secret Service daemon for that account. The daemon reads its unlock input on protected stdin at startup. Keep the unlock source in the operator's approved credential facility. Keep credentials out of argv, environment assignments, shell tracing, logs and plaintext staging files. Record how to recover the original unlock input for this collection and how to unlock the old collection on rollback.
5. Stage persistent units and verify their dependencies with `systemd-analyze verify`. The daemon binds to and follows its private bus (`BindsTo=`, `After=` and `PartOf=` for planned restarts). The front requires and follows pages and the daemon. Its `ExecStartPre=` checks the existing database, the unlocked default collection and exactly one unlocked item per required account on **every** start, before application code can create state or a signer. Use `User=openhands-front`, its group and explicit new `HOME` for front and pages. Pin the front's `OH_CANVAS_AUTH_STATE_DIR` to the exact new directory and select the native keychain. Set the new bus address only where needed. Replace conflicting assignments from older environment files and `UnsetEnvironment=` rules, and update writable paths and working directories. Check for `StateDirectory=` or other directives that would recursively change ownership of shared state. Keep the agent's existing home, credentials and authentication configuration, remove its old bus address and set `ProtectProc=invisible`.

   On Ubuntu 24.04 with systemd 255, put the encrypted unlock credential on the **daemon service**. Point the runtime and control directories at the private bus user's 0700 directory. Substitute the actual private bus unit and socket paths in these directives.

   ```ini
   [Unit]
   BindsTo=openhands-front-bus.service
   After=openhands-front-bus.service
   PartOf=openhands-front-bus.service

   [Service]
   Type=exec
   User=openhands-front
   Group=openhands-front
   Environment=HOME=/var/lib/openhands-front
   Environment=XDG_RUNTIME_DIR=/run/openhands-front-keyring
   Environment=DBUS_SESSION_BUS_ADDRESS=unix:path=/run/openhands-front-keyring/bus
   LoadCredentialEncrypted=unlock:/etc/credstore.encrypted/openhands-front-unlock
   StandardOutput=null
   ExecStartPre=/usr/bin/install -d -m 0700 /run/openhands-front-keyring/control
   ExecStart=/bin/sh -ec 'exec /usr/bin/gnome-keyring-daemon --foreground --components=secrets --unlock --control-directory=/run/openhands-front-keyring/control < "%d/unlock"'
   ExecStartPost=/bin/bash -c 'for i in {1..100}; do /usr/bin/busctl --address=unix:path=/run/openhands-front-keyring/bus call org.freedesktop.DBus /org/freedesktop/DBus org.freedesktop.DBus GetNameOwner s org.freedesktop.secrets >/dev/null 2>&1 && test -S /run/openhands-front-keyring/control/control && exit 0; sleep 0.05; done; exit 1'
   ```

   The shell opens the credential after systemd mounts the unit's credential directory, then replaces itself with the daemon. The decrypted credential mount lasts until that service stops. Restrict the encrypted source to the operator and configure `LoadCredentialEncrypted=` only on this unit. Keep its credential path out of the front, pages and agent units, and keep the front UID dedicated to its trusted services. Provider and signing keys stay in Secret Service.

   On the private bus, compare the Secret Service owner PID with the unit's `MainPID` and independently count the keyring daemon processes under the front UID. Require exactly one. Check the default collection's `Locked` property is false and run the required item-count checks before starting the front. If unlock fails, stop the candidate daemon, restore its original protected input and cold-start the same unit. A second unlock process can start another daemon. See [systemd service credentials](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html#Credentials) and [Secret Service item metadata](https://specifications.freedesktop.org/secret-service/latest/org.freedesktop.Secret.Service.html).

6. Check read/traverse access to the full selected builds, interpreter, JS dependencies and static files as the intended users with the candidate unit's filesystem restrictions. The agent account must have no write access to front-loaded files or their parents. Confirm the origin's existing service identity can still traverse its private socket directory. Document the dedicated old keyring storage, owner/modes, bootstrap units, activation sources and any other consumers. If unrelated services depend on its collection, resolve their ownership before isolating the directory.

### Stage the keyring, then quiesce and switch

Start the candidate daemon through its private bus dependency during staging. Keep application units on the installed pair. Confirm the new default collection is unlocked. Require zero matching items on the new bus before the first copy. In the protected operator shell, use the raw Secret Service representation end to end (the Canvas adapter encodes stored values). Keep tracing off, suppress tool diagnostics that might include item data, use `pipefail`, and run neither half of the pipeline separately.

```bash
set -euo pipefail
set +x
for account in "${accounts[@]}"; do
  item_counts openhands-front "$FRONT_BUS" "$account" 0 0
done
for account in "${accounts[@]}"; do
  runuser -u openhands -- env DBUS_SESSION_BUS_ADDRESS="$OLD_BUS" \
    secret-tool lookup service openhands-agent-canvas account "$account" </dev/null 2>/dev/null |
  runuser -u openhands-front -- env DBUS_SESSION_BUS_ADDRESS="$FRONT_BUS" \
    secret-tool store --label="OpenHands Agent Canvas" service openhands-agent-canvas account "$account" >/dev/null 2>&1
  item_counts openhands-front "$FRONT_BUS" "$account" 1 0
done
```

If staging fails, keep the live services on the original collection. Isolate the partially populated destination and resolve the failure before retrying. Stop all new keyring-related units and start the daemon through systemd from a cold service state. Verify exactly one daemon on its private bus and one unlocked match per required account. Exercise this same cold start and its failure path with synthetic credentials first. Keep traffic on the original pair until the persistent unlock method and the old collection's recovery method are established.

1. Confirm job-aware idle status, drain connections and quiesce the member front, pages, agent and any surviving agent jobs. Block automatic restarts, timers and socket activation during the cutover and record what to re-enable. Recheck for writers to SQLite, its sidecars and the audit file. Keep the private origin, tunnel and Access policy in place.
2. Stop the old unlock, daemon and private bus, disable their activation paths and confirm their processes and sockets are gone. **Before resuming any agent workload**, atomically rename the old dedicated encrypted keyring directory into an operator-only 0700 parent on the same filesystem. Preserve its original ownership and modes inside the inaccessible parent for rollback. Check that no other agent-accessible copy, open descriptor, unlock source or active old bootstrap remains. Use ownership, directory traversal, process/unit status and item-count checks only. Keep the original collection intact.
3. Set `new=/var/lib/openhands-front/.openhands/agent-canvas`. Create its parent mode 0700 owned by the front account. Require distinct, non-nested canonical paths on the same filesystem, no destination entry (including a dangling symlink), and recheck the recorded source directory and database inodes. Atomically rename the **whole** dedicated state directory with `mv -T --no-clobber -- "$old" "$new"` under the quiesced conditions. Verify the old path is absent and the new directory and database have the recorded inodes before changing ownership. Set the verified single-owner state tree to the front UID/group, preserve file modes and set the directory to 0700. Record each completed move and unit change in a private, credential-free cutover record. Keep Agent Server's persistence tree in place.
4. Install the staged drop-ins and reload systemd. Under the intended service identity, confirm the destination database is the recorded inode, the front's state and bus are accessible and the agent cannot traverse the front's home, runtime directory or quarantined keyring. Verify the effective unit settings and dependency edges. Release only the maintenance activation blocks for the selected units. Start the selected Agent Server first and check readiness, then pages and the front through its cold-start dependencies. Require the front to open the moved database. Match running process paths to both pins. Compare public JWKS, issuer, audiences, provider set and Guest flag with preflight. Check ordinary sign-in/session continuity through Access with the owner when available, anonymous denial at the public hostname and aggregate membership continuity. Use isolated members for a read/write/socket smoke. Keep the old bootstrap inactive. A mismatch triggers rollback before admitting work.

### Roll back the account split

Quiesce the front, pages and agent again and prevent autoactivation. Follow the completed moves in reverse. If only staging ran, stop and isolate the candidate bootstrap and leave the original services in place. After a state move, return the **current** complete member-state directory to its recorded original path while all writers are stopped, so completed session and audit changes travel with it. Require the destination to be absent and restore original ownership and permissions. Stop the candidate daemon and bus and check their sockets are gone. Return the quarantined encrypted collection to its original location and verify original ownership and modes. Restore the exact previous unit/drop-in files, old build pair, activation settings and old private bootstrap. Reload systemd, bring up the old bus, daemon and unlock in order, and require the original unlocked signer and configured provider entries. Run only the old bootstrap. After the old Agent Server is ready, start pages and front and repeat the database-inode, session, public-key, provider and Access checks. If an original path is occupied or recovery of the old unlock fails, keep the applications stopped and preserve both states.

**Rehearsal evidence.** A disposable Mac fixture ran the Canvas front and GitHub provider stand-in through sign-in, a move from a non-default database path, restart and rollback. The original browser session, writer role and generation, Guest setting, database inode and full public JWKS survived both moves. Separate shell fixtures exercised absent, locked and duplicate required items, absent optional Google, a populated destination and lookup/transport failures. These used synthetic keyring replies. A disposable Ubuntu 24.04.5 VM running systemd 255 reproduced `208/STDIN` with `StandardInput=file:%d/unlock`. A separate unlock process produced two daemons. With the foreground daemon above, starting the fixture front brought up one daemon and two unlocked synthetic items. Missing unlock input, a wrong password and a missing signer each prevented the front's start command from running. Restoring the original protected input restored cold startup. Repeat the cold start and service-account filesystem checks with the target units before moving live state.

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
