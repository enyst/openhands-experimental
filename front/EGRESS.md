# Protected credentials (opt in)

The front user owns registration and a separate Node process. By default the
member front, sign-in, scoped application keys and launchers are unchanged. Use
this only with a trusted front user and a separate, unprivileged agent user.
The existing two-user split alone does not start this service.

## Operating contract

* Use the front user's unlocked Keychain or Secret Service session, trusted
  PATH, binaries, environment and code outside all agent-writable directories.
  Keep home, keyring and D-Bus session private. Disable process diagnostics,
  core dumps, tracing, HTTP debug logs and shell tracing. Do not share a UID.
* Give only the gate and intended agent access to a dedicated group. Provision
  a canonical gate-owned socket directory mode 0750 beneath trusted parents,
  e.g. /run/oh-egress, with that group. Use this group as the gate's primary
  group so the socket (0660) is accessible. Use a supervisor with a fresh
  runtime directory on restart. A stale socket stops startup.
* As that trusted user run `node front/egress.mjs serve /run/oh-egress/gate.sock`.
  No network listener, management endpoint, file fallback or TLS interception
  (`--proxy` adds the last, see [Outbound proxy](#outbound-proxy)).
  The gate reads native entries synchronously at mint and use. A slow keyring
  can stall this separate process. Use a dedicated instance per trust domain.
* Pipe a single token from a trusted no-echo prompt to
  `node front/egress.mjs set GITHUB_TOKEN` or replace the name with
  `OPENAI_API_KEY`. Never use argv, environment variables, a literal shell
  command, a file or a conversation to supply a token. Registration emits
  only a scoped `gate:v1:NAME:<random>` reference. Treat it as sensitive.
  Each name has one slot. Save only that reference in the paired runtime.
  The ordinary Secrets form is still an agent-side store. It cannot safely
  receive a protected value. Prefer newly issued narrow credentials, retire
  previous keys separately and start a fresh session after migration.
* Run `node front/egress.mjs delete GITHUB_TOKEN` on the trusted side to
  revoke the native entry before removing its agent-side reference.
  Removing just the reference does not revoke copies. Serialize administrative
  operations. If registration or deletion fails, stop the gate until repaired.
  Replacement changes generation and requires distributing a new reference.
  Requests already dispatched can complete. Restart clears every lease,
  while references survive until rotation or deletion.

## Protocol for any runtime

Use HTTP over this Unix socket exclusively. POST /mint with Authorization
Bearer followed by the reference, no body. A 200 response contains an
opaque ohs1_ stand-in (32 random bytes, 15 minutes idle, up to 4096 active,
oldest evicted first). Present it as a Bearer credential to one matching route.

| Registration | Local route | Fixed HTTPS destination |
| --- | --- | --- |
| GITHUB_TOKEN | GET /github/user | api.github.com/user |
| OPENAI_API_KEY | POST /openai/v1/chat/completions | api.openai.com/v1/chat/completions |

The latter supports non-streaming gpt-4o-mini JSON. Request limit 1 MiB,
response limit 4 MiB. The gate constructs headers and destination, never
follows redirects and only relays successful JSON, checking for a literal
credential in the reserialized response. Upstreams are trusted to keep
credentials private. No general defense against a malicious recipient.
The audit stream has time, operation, status and known slot on use only.
Unknown or expired credentials return 401, unsupported requests 403, upstream
failure 502 and store errors 503. Treat all errors or missing sockets as
terminal for that request. Never retry with a real key.

This protects only these explicit requests. No transparent gh, git, SSH,
CONNECT, signing, query credentials, database, OAuth files, ACP refresh,
streaming, custom URLs or general outbound enforcement. Direct connections
never obtain substitution. Group members with references can use their
grants, including incurring provider costs. There is no per-chat fence.

## Outbound proxy

The routes above need a client that knows them. With
`node front/egress.mjs serve /run/oh-egress/gate.sock --proxy` the gate also
answers `CONNECT` on the same socket: an ordinary HTTPS proxy, so git, gh,
pip, npm, curl and every model client work unchanged. `front/proxy.mjs` starts
[Anthropic's srt-proxy](https://github.com/anthropics/sandbox-runtime)
(Apache-2.0, pinned) as a child that holds no credential. It asks the gate
about each request and gets a yes with at most one credential, or a no.

* Only HTTPS to the hosts listed in `HOSTS` leaves. Add a host there.
* A request carrying a GITHUB_TOKEN stand-in (Bearer, token, or git's Basic)
  leaves for github.com or api.github.com with the real token in its place. Sent anywhere else it is refused. An expired one gets 401.
* A request without a stand-in passes unchanged, with whatever ordinary key it
  carries. That is how public reads and unprotected model keys work.
* With a stand-in the agent may read everything the token can, and write only
  what `WRITES` and `MUTATIONS` in `front/proxy.mjs` list: git pushes, files and
  refs, pull requests, issues, comments, reviews, labels and re-runs. Merging,
  settings, secrets, organizations, token minting and whatever GitHub adds next
  are refused. GraphQL mutations must pass their input as variables, as gh does.
* This is a second fence. A push to an unprotected main branch is a push like
  any other, and a push can change a workflow. Register a fine-grained token
  with the fewest repositories and permissions that work, never admin, and
  protect the branches that matter.
* A token registered for one repository, OPENAI_API_KEY and approved host slots
  keep their fixed routes. The proxy never widens them.
* srt-proxy opens TLS, so clients must trust `ca.pem`, written beside the
  socket. Its private key is made once and stays in the native store as
  `canvas-egress-v1-ca`. Delete that entry and restart to renew it (it lasts
  825 days). Clients that pin certificates do not work.
* Each decision is one audit line with method, host, path without its query,
  slot and status. If srt-proxy dies the gate stops with it, for the
  supervisor to restart both.

[deploy/egress/proxy](../deploy/egress/proxy/README.md) wires it into the box.

## Verify · F14 protected create, list, edit and agent access

Use [Server #83](https://github.com/enyst/openhands-agent-server/pull/83)
with the scoped lookup and description-edit changes. Local Settings → Secrets
accepts **references only** for this workflow. A new secret without a gate
reference is still an ordinary agent-side secret. GitHub /user here is a
synthetic transport smoke. It confers no repository authorization.

1. In a disposable test profile, save the synthetic registration as GITHUB_TOKEN.
   Reload. Only the name, description and gate scope may return in the list.
2. Edit the description with Value blank. The name stays fixed. The typed client
   sends the reserved `gate:v1:keep` instruction without fetching a value.
   A missing entry must fail. Try a synthetic mismatched slot and an ordinary
   replacement. Save stays disabled. A fresh matching reference can replace it.
3. Launch a conversation with the entry in scope. The lookup carries only the
   scope and relative URL, plus ordinary lookup metadata. Local launch stops if
   the list request fails because the protected set is then unknown. Verify the
   command and unavailable-gate cases in Server docs/protected-credentials.md.
4. Delete the synthetic registration in the trusted process, then the entry
   in Settings. A scoped lookup in the old conversation must fail.

For repeatable component and client checks, run

```sh
npm test -- __tests__/api/secrets-service.test.ts __tests__/api/agent-server-adapter.test.ts __tests__/components/features/settings/secrets-settings __tests__/routes/secrets-settings.test.tsx src/api/no-direct-agent-server-calls.test.ts
```

## Verify · Gate transport

Run `node --test __tests__/scripts/egress.node.mjs` with Node 24, curl and
OpenSSL. The test drives a temporary socket, the Secret Service adapter
with an in-memory tool double, and a disposable loopback TLS origin. Check
header delivery, no returned credential, scope, expiry, rotation, deletion,
refusal, restart and audit. No developer Keychain access.

`node --test __tests__/scripts/egress-proxy.node.mjs` runs real git (clone,
commit, push) and curl through the proxy to a disposable GitHub on loopback.
It checks that only that origin sees the token and that merges are refused.

Separate release gate on a disposable two-user Linux VM only. Use an empty
temporary Secret Service session, synthetic data and the same loopback
fixture. Confirm the trusted CLI can register, rotate and delete, the agent
can use the socket, an unrelated user cannot connect, the agent cannot
read the trusted directory or keyring session, and stopping the gate fails
protected calls. Verify ownership and process isolation there. These are
unverified OS checks. A future transparent egress project needs separate
kernel routing, trust rollout, protocol policy and VM tests.

For a separate, opt-in single-origin PR reader, see the [offline guest recipe](../deploy/egress/github/README.md).

## Optional member registration

In the [single-repository guest](../deploy/egress/github/README.md), give
the test front and the gate the same OH_EGRESS_GITHUB_REPOSITORY and
access to the same private lab Secret Service. Start with empty slots.
Keep the member origin trusted and isolated from untrusted page content.
Require HTTPS outside loopback. Disable body capture, tracing and disk
buffering on every hop in front of /auth. Do not run simultaneous CLI,
agent or browser changes to the shared slot.

For GitHub, only the **Protected GitHub token** card under Settings → Secrets talks to
the native store. Ordinary forms and chat requests retain their existing
semantics. A signed-in human writer uses the local member backend, chooses
Add secret in the card, verifies the fixed API host, repository and
Authorization scheme, then supplies the token. The browser holds the input
until submission. Do not save it in a password manager or capture a trace.
The same-origin front accepts only the configured repository and native
adapter. No Basic auth, custom headers, cloud or remote backends. The
agent sees only a reference through the existing Settings SDK. Start a new
conversation and follow the guest read recipe. No environment setup on the
agent other than the existing gate and test-only public trust.

Edit replaces the token and expires old leases on next use. Delete revokes
native access before unlinking the protected row. A metadata version rejects
stale native edits in the single front. Native storage and Agent Server
settings are separate writes. Treat errors as uncertain until reloading.
An unlinked registration can be rotated again or revoked in the card. After
a failed unlink, remove the stale reference through ordinary Settings only
once revocation is confirmed. The UI cannot verify that an independently
edited protected row points to the current generation. Check with a fresh
synthetic read. A legacy or mismatched native slot requires the original
operator to reconcile it. Never paste the token into a fallback form.

## Approved host cards

The optional [offline host recipe](../deploy/egress/hosts/README.md)
adds a separate card per approved HTTPS GET. Keep the private native
store, secure local writer origin and capture restrictions above. The
operator supplies public OH_EGRESS_TOKEN_ROUTES metadata. Each card
identifies one exact destination and protected slot. Use only the masked
field in the matching card. The header is fixed to Authorization Bearer.
The existing two-step link, rotation and revoke-first deletion rules apply.
Do not offer a grant to an untrusted or credential-reflecting endpoint.
Outside that guest there is no routing or trust setup. Leave the variable
unset to omit the cards and disable generic grants.
