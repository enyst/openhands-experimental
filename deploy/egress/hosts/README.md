# Protected HTTPS GETs in an offline guest

This opt-in extends the existing HAProxy relay to a small list of approved
destinations. It requires the named-slot Server change
[enyst/openhands-agent-server#85](https://github.com/enyst/openhands-agent-server/pull/85).
Start with a fresh network-disabled disposable Linux VM, synthetic data,
a private test-only Secret Service and an isolated member origin. Never
change host trust, user traffic or an existing service. Keep deployments
disabled pending a representative stock startup and actual relay checks.

## Scope

A trusted operator chooses up to eight distinct lowercase DNS names and a
single exact GET path per name. No IPs, wildcards, ports, queries, arbitrary
headers or request bodies. Keep api.github.com and api.openai.com on their
existing dedicated policies. A name is OH_HOST_ followed by an uppercase
letter and at most 31 additional uppercase letters, digits or underscores.
Use trusted read-only JSON resources that neither reflect credentials nor
expose sensitive headers or transformed keys. The gate rejects non-200
responses, redirects, invalid or oversized JSON and literal token reflection
after JSON normalization. It discards response headers. It cannot establish
that an arbitrary API is safe to authorize. Only fixture endpoints belong here.

Each connection stays inside the agent network namespace. Its hosts file
routes the approved name to HAProxy on private loopback. A short-lived
guest certificate covers only these exact names. HAProxy pairs SNI, Host
and URL and passes requests over the existing gate socket. Node checks
the lease against the current native registration and configured name,
host and path on every use, including direct socket clients. It constructs
a new verified HTTPS request with a fixed Bearer header. The lab gate
directs this to a synthetic loopback recipient with explicit TLS trust.
Unrelated web traffic stays blocked. There is no public listener, CONNECT,
global trust change, certificate pinning support, Basic auth or general
proxy. Repository writes and review operations stay out of scope.

## Verify in the guest only

1. Follow [the member recipe](../verify/MEMBER.md) using these paired
   revisions, the full **lab** gate and the original protected chat
   profile. Keep its terminal tool and all existing isolation settings.
   Use the same test lab user, bus and native collection for the front and
   gate. Set the following public metadata on both trusted services and
   in the renderer environment, never in the box. For systemd put the
   entire assignment in single quotes after Environment= and remove the
   inner shell quotes around the JSON.

   ```sh
   export OH_EGRESS_TOKEN_ROUTES='[{"name":"OH_HOST_REPORTS","host":"reports.example.test","path":"/v1/status"}]'
   ```

   Optionally keep OH_EGRESS_GITHUB_REPOSITORY=lab/sample on all three
   for the separate [GitHub read](../github/README.md). This is independent
   of the reports token. Skip GitHub registration if testing reports alone.
2. Stage the maintained distro HAProxy package and locked oh-github user
   as in the GitHub recipe. Issue the guest certificate there with SAN
   reports.example.test and, only for the combined test, api.github.com.
   Keep the same github.pem credential path (root-only key, mode 0600,
   guest tmpfs). The public CA goes to /run/oh-github/ca.pem. Discard
   issuer keys. Inside the guest, render the public files into the
   root-owned /run/oh-github directory. Make the directory traversable
   by oh-github. Use mode 0644 for the public files so oh-agent can read
   hosts and ca.pem through their bind mounts. Keep github.pem mode 0600.

   ```sh
   node deploy/egress/hosts/render.mjs hosts > /run/oh-github/hosts
   node deploy/egress/hosts/render.mjs haproxy > /run/oh-github/haproxy.cfg
   ```

   Require successful exits and nonempty outputs before proceeding. Use
   ../github/oh-box-github.service with hosts/relay.conf as its drop-in.
   Use hosts/box.conf as the sole HTTPS drop-in for oh-box.service in
   place of github/box.conf. Verify the units and follow the member start
   sequence with HAProxy between route and box. Its preflight must pass
   haproxy -c with the unit's credential. Check the agent alone has the
   private hosts mapping and public anchor. Record the unmodified 120 s
   startup result. A relay substitute or longer emulation deadline leaves
   those checks open.
3. In the signed-in writer's Settings → Secrets page, choose Add secret
   on the card for reports.example.test. Confirm OH_HOST_REPORTS, GET
   /v1/status and Authorization Bearer. With all capture disabled have
   the lab harness fill an in-memory synthetic value matching fixture-
   followed by 60 random lowercase hex digits. Do not type a value into
   the ordinary form. Reload. Check only safe metadata and scope gate:v1.
   The reader and application key must have no card or retry warning.
4. For the reports conversation, replace GITHUB_TOKEN in the member
   recipe's agent profile secret_refs, conversation secrets key and
   LookupSecret URL with OH_HOST_REPORTS. Keep scope gate:v1. Use the
   reports card above in place of the GitHub reference step. In a fresh
   conversation send lab-run-terminal-host. The fixed fixture
   uses this ordinary command inside the guest.

   ```sh
   printf 'Authorization: Bearer %s\n' "$OH_HOST_REPORTS" |
     curl -q --noproxy '*' --cacert /etc/oh-github/ca.pem -fsS -H @- https://reports.example.test/v1/status
   ```

   Expect only {"status":"synthetic"} from the tool. The SDK sees the
   explicit variable name and supplies a temporary lease. No upstream
   credential goes to the agent. Repeat with a fresh lease after gate
   restart and after 15 minutes idle. Stop the private store, require
   failure, then use its supervised recovery. Rotate through Edit and
   verify a fresh conversation succeeds. Delete through the card, confirm
   revocation and no row, restart and verify continued refusal. Check
   logs, transcripts and agent files for absence of synthetic token markers
   without printing them. Discard the guest and all test trust.
5. Removing a route disables it at the gate after restart. Restoring the
   identical policy can restore access to an existing registration.
   Revoke before changing policy. A mismatched native slot blocks the
   host list until reconciled. Only the trusted operator may retire an
   orphaned slot with the existing gate CLI delete command. Check the
   member guide for partial writes and recovery.
