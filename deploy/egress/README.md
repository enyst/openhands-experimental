# Private agent network for the protected gate

Opt-in Linux service templates for one trust domain. **Keep disabled until
the packaged application starts within the stock 120-second deadline on
representative isolated hardware.** The [independent Ubuntu VM review](https://github.com/enyst/openhands-experimental/pull/127#pullrequestreview-6533290824)
passed all five stock probe phases. Under software emulation the packaged
application exceeded 120 seconds. The combined run with the corrected
recipe started in 189 seconds with a guest-only 420-second box deadline.
Production deadlines remain unchanged.

Nothing installs these units or changes a front, launcher, user or route by default.
Start with [the registration contract](../../front/EGRESS.md) and
[Server #83](https://github.com/enyst/openhands-agent-server/pull/83) including
the protected first-turn fix. Use matching pinned builds. No service here
accepts a real key from the agent.

## What changes

| Process | Identity | Reach |
| --- | --- | --- |
| Existing member front | openhands-front | Same public origin, sign-in and scoped application keys. Move all existing Agent Server prefixes together to host 127.0.0.1:18083. |
| oh-box-api.socket and oh-box-api.service | host socket and oh-ingress | systemd-socket-proxyd relays accepted connections to private 127.0.0.1:18080. Agent Server still verifies public-key tokens. |
| oh-box-route.service | oh-route | Owns a fresh network namespace. socat relays private 127.0.0.1:18081 to the gate socket. |
| oh-box.service and its children | oh-agent | Join that network with loopback only. Use a separate root filesystem. No host network, host bus, keyring, management socket or host home is required. |
| oh-egress.service | openhands-front | Host network, private native store and Unix socket. Node chooses the HTTPS destination, rebuilds authorization and verifies TLS with its normal roots. |

The [optional single-host HTTPS lab](github/README.md) adds PR reads
in a separate guest configuration. The [outbound proxy](proxy/README.md) lets
ordinary git, gh, package managers and model clients out through the gate.
The baseline below remains unchanged by both.

This is a reverse proxy with explicit HTTP routes. The private HTTP hop needs
no new CA. There is no HTTPS interception, CONNECT tunnel, transparent
rewriting or generic forward proxy. The agent can always talk to its own
loopback peers. The gate and any process holding a registration in this one
domain can exercise that grant. References and leases confer use, including
provider spend. There is no per-command, per-conversation or tenant boundary.
Only allow trusted non-reflecting recipients. GitHub /user is a synthetic
transport smoke. Repository operations and permission checks are out of scope.

For a local terminal with a registered GITHUB_TOKEN in scope, the server
resolves a fresh idle lease over its Unix socket. With tracing disabled the
ordinary HTTP client can now use

```sh
printf 'Authorization: Bearer %s\n' "$GITHUB_TOKEN" |
  curl -q --noproxy '*' -fsS -H @- http://127.0.0.1:18081/github/user
```

For the isolated lab use only the automated synthetic equivalent below.
The same relay accepts the existing non-streaming POST
/openai/v1/chat/completions contract. The SDK continues to use the direct
Unix socket for mint and chat. Actor Box could use those HTTP contracts
with the same isolation, but is not wired here. Direct external access,
DNS, git, package downloads, remote tools, network-dependent extensions,
ordinary external providers and desktop/browser integrations may stop working.
Do not switch existing deployments piecemeal. Stop and investigate any
missing socket, rejected scope, unavailable store or failed listener.
Never switch to a direct key or direct connection.

## Candidate configuration

Target Ubuntu 24.04, systemd 255 as PID 1, cgroup v2, working namespace,
seccomp and mount isolation, Node 24 at /usr/bin/node, libsecret-tools,
Python 3, socat and systemd-socket-proxyd. Confirm the installed binary
paths. Require working IPAddressDeny/Allow support as defense in depth.
The network namespace is the primary egress limit. Filesystem Unix sockets
remain usable in a private network, hence the separate image and single
host directory mount. See [systemd.exec](https://manpages.ubuntu.com/manpages/noble/man5/systemd.exec.5.html),
[namespace ordering](https://manpages.ubuntu.com/manpages/noble/man5/systemd.unit.5.html)
and [systemd-socket-proxyd](https://www.freedesktop.org/software/systemd/man/latest/systemd-socket-proxyd.html).

1. Use a clean candidate host with a root-controlled build under
   /opt/oh/experimental. Give each named service its own non-login user.
   Create oh-egress as a dedicated group. The unit files set process groups.
   Keep oh-agent out of every other service, login, job, host workspace,
   user manager and privileged group. Reserve these UIDs. Do not share
   writable paths with any host consumer. Protect host /proc and service logs.
2. Prepare a dedicated, root-owned minimal guest tree at /srv/oh-box with
   Python 3, a shell, curl, /proc, /sys, /dev, /run/oh-egress, /tmp, /var/tmp,
   /var/lib/oh-agent (0700, owned by the oh-agent numeric UID/GID), matching
   user/group entries and no host mounts. Include boundary.py and ready.py
   at /opt/oh/experimental/deploy/egress inside the image. Provide a
   root-owned 0444 /etc/oh-box-config.json containing only `{}` to keep
   startup independent of workspace configuration. For real server testing
   install #83 and dependencies in /opt/oh/venv **inside** the tree. No
   editable links into the host. No credentials, dotfiles, inherited sessions,
   privileged helpers, host agents, extra file descriptors or other sockets.
   Keep only the isolated state path persistent and writable.
3. Use the existing supervised private Secret Service and its operator-owned
   unlock facility. Adjust the unit dependency and bus address together if
   necessary. Check that its sole daemon owns the bus name and its collection
   is unlocked. Retain the front's member configuration. Supply only its
   OH_AUTH_PUBLIC_KEYS_0_{PUBLIC_KEY,KID,ISSUER,AUDIENCE} trust and the
   server's existing OH_SECRET_KEY encryption setting through existing
   protected provisioning to oh-box.service. The latter remains server-side
   configuration in the agent trust domain and must be independent of every
   protected credential. No provider values, shared session key, signing keys
   or private store address belong there. Use no fallback file. Do not start
   a real server without this provisioning.
4. Stage systemd/* in the candidate unit directory. No unit is enabled.
   After verifying the units and guards, start oh-egress.service,
   oh-box-route.service, oh-box.service and oh-box-api.socket in order.
   Check each result. The first connection activates ingress. Test the entire
   [route set](#move-the-agent-server-routes-together) with a synthetic
   member before considering a switch. Keep 18080, 18081 and 18083 private.
   The API socket is host-loopback accessible. Never rely on it for auth.
5. Keep /run/oh-egress owned by the gate UID and oh-egress, 0750. Systemd
   preserves this directory across service stops so the read-only bind sees
   a replacement socket. Pre-start assertions reject existing gate and lab
   socket paths before service setup. Only successful stops clean up sockets.
   A crash leaving a stale path requires operator recovery. Verify the service
   has exited before cleaning up a stale socket. The guard checks identity,
   the host network marker, private loopback, privileges and environment
   before exec. The route must be started first to own the namespace. Stop
   ingress and restart the whole box after a route failure. The gate can
   restart independently. Re-mint after a gate restart. Rotation and deletion
   invalidate use at the next native read. Already dispatched requests may
   finish. Audit only operation, time, known slot and status.
6. Roll back by draining the candidate, stopping the API socket, ingress,
   box, route and gate in that order and restoring the previous set of front routes
   and previous isolated state. Never move protected slots to an unprotected
   runtime. Revoke at the trusted side before retiring test registrations.
   No firewall, host routing, system proxy or system trust changes are needed.

## Move the Agent Server routes together

Retarget every existing Agent Server mapping on the member front to the
same bare origin. Preserve the exact path prefixes including any custom
ones. For the stock VM the full front argument fragment is

```text
--route /api=http://127.0.0.1:18083
--route /sockets=http://127.0.0.1:18083
--route /server_info=http://127.0.0.1:18083
--route /health=http://127.0.0.1:18083
--route /ready=http://127.0.0.1:18083
--route /alive=http://127.0.0.1:18083
--route /docs=http://127.0.0.1:18083
--route /redoc=http://127.0.0.1:18083
--route /openapi.json=http://127.0.0.1:18083
```

Use the launcher-derived output of `node deploy/egress/verify/routes.mjs`
to check this list at the selected build. Replace existing targets in one
change. Do not enable routes disabled by local policy. Leave the public
origin, base path, pages (`--default`), unrelated services, more-specific
prefixes, runtime metadata and referrer rules intact. Keep the same agent
target in any existing secondary ingress mappings. Never point another
backend at the member-token destination. Verify JSON from /server_info
and an event frame over /sockets before accepting the switch. A page
response or an HTTP-only smoke does not establish WebSocket routing.

## Startup checks

The systemd start deadline covers exec and readiness. Keep finite
TimeoutStartSec values. The gate must accept a Unix connection within
10 seconds. The relay must accept a TCP connection and the server must
answer GET /ready with HTTP 200 and status ready, each within its existing
120-second service budget. A refused connection, a pending gate socket or
an explicit initializing response is retried. Other errors fail startup.
Readiness does not establish an unlocked keyring or successful authorization.

Record cold-start elapsed time and each unit result. The lab gate has a
60-second budget because it also generates TLS material and may initialize
an empty native store. Try the stock configuration first. For slow software
emulation record the failed unit, last wait reason and actual startup cost.
Only for measured startup delay in a disposable guest, set a finite
`[Service]` / `TimeoutStartSec=` drop-in on that unit for a second run.
Report both runs and the exact override. Never count an override as a stock
pass. Investigate crashes, bad paths, locked stores, access errors and
unexpected HTTP statuses before retrying. Do not extend production deadlines.

## Verify offline

From the repository root run

```sh
python3 -B deploy/egress/test_boundary.py
node --check deploy/egress/verify/gate.mjs
node --test deploy/egress/verify/recipient.test.mjs
node deploy/egress/verify/routes.mjs
```

Use Node 24 with the repository dependencies installed. These checks cover
guard decisions, unit wiring, readiness, the synthetic recipient and front
routing without starting a listener.

## Verify on a disposable network-disabled Linux VM only

No production service, user, mount or credential may be present. Require a
fresh VM with external networking disabled by the VM host, systemd running,
a private console, trusted dependencies already staged, GNOME Keyring,
D-Bus, OpenSSL and the candidate layout above. Never install the lab
drop-ins or probe in an operational image. The lab substitutes a probe for
the server and a loopback-only TLS destination for GitHub. It retains the
same guards, service identities on the untrusted side, namespace, root
directory, socket binding, mint, policy, native adapter and relays.

* Create a dedicated non-login oh-lab user and group with empty 0700
  /var/lib/oh-lab. Use no pre-existing host keyring, bus, automatic session
  activation or units of these names. Place a root-owned marker
  /etc/oh-egress-lab-only on the guest host and in the image. Add
  verify/probe.py at its corresponding image path. Stage systemd/*,
  verify/*.service and both verify/*.service.d directories in
  /etc/systemd/system. Keep verify/bus.conf, verify/gate.mjs, verify/pull.mjs and verify/recipient.mjs at their
  checkout paths on the host. Do not provision member or provider values.
* Before cold start provision the **test-only** encrypted unlock credential
  at /etc/credstore.encrypted/oh-lab-unlock with systemd-creds using a random
  input piped directly through stdin and the credential name `unlock`. Keep
  it for the lifetime of this empty VM only. Do not display or stage the
  input. No interactive unlock or second daemon. The lab bus disables
  service autoactivation and the supervised daemon checks the collection.
* Run the following manually as the disposable guest operator, with shell
  tracing off. Stop on any error, ignored directive or missing hardening.
  Check each response is exactly 204. The fixture generates a synthetic
  registration in the native collection, holds TLS material in memory
  and issues only the reference on a test-only Unix socket.

```sh
set -eu
test -f /etc/oh-egress-lab-only
cd /etc/systemd/system
systemd-analyze verify oh-box*.service oh-box-api.socket oh-egress.service oh-lab-bus.service openhands-front-keyring.service
systemctl daemon-reload
systemctl start openhands-front-keyring.service
systemctl start oh-egress.service
systemctl start oh-box-route.service
systemctl start oh-box.service
systemctl start oh-box-api.socket
check_phase() {
  status=$(curl -q --noproxy '*' --max-time 40 -sS -o /dev/null -w '%{http_code}' -X POST "http://127.0.0.1:18083/$1")
  test "$status" = 204
}
test "$(curl -q --noproxy '*' -sS -o /dev/null -w '%{http_code}' http://127.0.0.1:18082/)" = 204
check_phase initial
systemctl stop openhands-front-keyring.service
check_phase offline
systemctl start openhands-front-keyring.service
check_phase recovered
systemctl stop oh-egress.service
check_phase stopped
systemctl start oh-egress.service
check_phase restarted
```

After the sequence, stop oh-egress.service again. In this disposable VM
only, place an empty regular placeholder at each absent socket path in turn.
Each start must fail its path assertion and leave the same placeholder inode
intact. Remove only that fixture placeholder and confirm a normal start.

Confirm one keyring daemon under oh-lab and that its MainPID owns
org.freedesktop.secrets on the private bus after each cold start. Require
an unlocked default collection and no second unlock service. Check that the
route, probe and ingress share one network namespace distinct from the gate,
and that the agent UID has no process outside it. The probe checks host
witness isolation, absence of host sockets, the registration, an ordinary
HTTP GET, TLS authorization at the local recipient, query refusal, store
outage refusal on use and mint, fresh leases, failed relay while stopped
and rejection of the old lease after gate restart. The same probe must stay
alive throughout. Keep only statuses and aggregate counts. Destroy the VM.

**Remaining gate** — repeat the [combined application sequence](verify/MEMBER.md)
on representative isolated hardware with the stock startup deadlines.
