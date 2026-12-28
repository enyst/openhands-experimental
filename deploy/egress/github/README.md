# One HTTPS origin for read-only PRs

Lab only, disabled by default. This extends the [isolated box](../README.md).
The guest maps exactly api.github.com to its private loopback. HAProxy
terminates HTTPS for that name alone and connects to the existing Unix
socket. The gate parses a narrow GET grammar and builds a fresh HTTPS
request to the fixed public origin with normal certificate verification.
The proxy never receives a real token. The agent may reach the Unix socket
directly, so Node enforces the same policy there. There is no generic
forwarder, dynamic certificate issuance, host trust change or direct egress.

Set OH_EGRESS_GITHUB_REPOSITORY to the identical case-sensitive owner/repo
on the trusted registration process and trusted gate. Scope lives alongside
the credential in the native record. Setting the option alone gives old
credentials no new permissions. Registration replaces the one GITHUB_TOKEN
slot. A scoped generation supports only PR metadata and file summaries.
Never rotate a legacy slot implicitly. Its /user smoke remains available
with an unscoped generation. The existing chat slot is independent.
Disabling the gate option stops use of scoped generations. Revoke in the
native store to retire the generation permanently. Never grant a credential
broader than read access to the intended repository.

An explicit stand-in in Authorization (Bearer or gh's token scheme) is
required. Only the canonical metadata path and 100-file pages 1 through 30
are accepted. No redirects, client-defined headers, bodies, review writes,
other protocols or certificate-pinned clients. Other web traffic stays
blocked. Upstream failures and pages exceeding 4 MiB fail the read. Titles
and file names are untrusted content. No diffs, links or response headers
are relayed. The client compares projected metadata including both commit
IDs before and after all pages and rejects duplicate names, changed metadata,
wrong counts or more than 3,000 files. REST pagination is not atomic.
The helper emits JSON only on completion. Terminal observations can truncate
large output at 30,000 characters. Verify the complete JSON and file count
in the client before relying on it. The two-page fixture fits that limit.
This evidence grants no authority to post, approve, push or merge.

## Verify in an offline disposable Linux VM

1. Use a fresh [member guest](../verify/MEMBER.md) with no external adapter,
   the test-only native store and the loopback **lab gate**. Set
   OH_EGRESS_GITHUB_REPOSITORY=lab/sample in its full-mode service drop-in
   and in the trusted test registration process only. Keep all existing
   service defaults and the stock startup gate. Stage a maintained distro
   HAProxy with systemd support in the guest and /usr/bin/gh in the box.
   Create a separate locked oh-github user. Its only extra privilege is
   binding the private low port. Keep it outside the agent root.
2. Inside that disposable guest alone, provision a short-lived test
   certificate for the single DNS SAN api.github.com and a private key
   under root-only /run/oh-github/github.pem (PEM chain plus key,
   mode 0600 on tmpfs). Put its test public trust anchor at
   /run/oh-github/ca.pem. Use an isolated guest issuer and discard its
   private key. Do not import the CA into a system or browser trust store.
   No other hostname should be issued. Only the public anchor is mounted
   in the agent. No private key belongs in the checkout or agent image.
3. Install oh-box-github.service with its matching name and box.conf as
   an optional oh-box.service.d drop-in in the guest. Keep haproxy.cfg at
   its specified immutable path. Include this folder in the immutable box
   checkout. Verify units, reload and start per the member recipe. Confirm
   route, HAProxy and box share private loopback, separate from Node.
   Confirm only the box sees the modified hosts file and the guest-specific
   certificate verifies without insecure options. Keep tracing disabled.
4. Register the two disposable slots per MEMBER.md, using the repository
   option on GitHub registration. Save only the references. Start a new
   conversation with the terminal tool. Send lab-run-terminal-pr. The
   synthetic chat recipient requests this ordinary command in that box.

       test -n "$GITHUB_TOKEN" && python3 -I /opt/oh/experimental/deploy/egress/github/read_pr.py lab/sample 7

   The command explicitly names the credential for the SDK. The helper
   requires a lease, gives gh a clean home and that stand-in, and scopes
   SSL_CERT_FILE to the child. It uses gh api against the usual GitHub
   hostname, with no debug output, auth login or disk cache option.
   Expect one completed JSON object with head of 64 a's, base of 40 b's
   and 101 distinct files from two pages. Check the four successful
   reads, the synthetic recipient's header check, and absence of fixture
   values in events, output, logs and agent state. For a different repo
   expect a nonzero exit and no partial output. Repeat after native
   revocation and gate restart. Keep only booleans and counts in evidence.
   This establishes transport against a fixture, never GitHub authorization.
5. Destroy the guest with its transient keys. Before operational use,
   independently validate the proxy and the stock startup deadline on
   representative isolated hardware. No host or production installation
   is part of this recipe.

Offline source checks from the repository root

    python3 -B deploy/egress/github/test_read_pr.py
    node --test __tests__/scripts/egress.node.mjs deploy/egress/verify/recipient.test.mjs
    python3 -B deploy/egress/test_boundary.py
    node deploy/egress/verify/routes.mjs
