# Outbound proxy for the box

Optional, on top of the units in the [parent folder](../README.md). The box
keeps its private network with loopback only. The port that already leads to
the gate also serves its [outbound proxy](../../../front/EGRESS.md#outbound-proxy), so tools
that honour `HTTPS_PROXY` work inside the box: git, gh, curl, pip, uv, npm,
Node and the Agent Server's own model calls. Nothing else gets out.

```text
oh-box  ->  127.0.0.1:18081  ->  /run/oh-egress/gate.sock  ->  gate + srt-proxy  ->  internet
```

## Before you enable it

Everything in the [parent folder](../README.md) about disabled units applies:
first the packaged service has to pass the stock 120-second start and the
restarts below on representative isolated hardware. Use synthetic recipients
and a synthetic model there. For the first real trial, register a fine-grained
token that can only read one repository. Within the proxy's list of allowed
writes, the token's own permissions decide, so whether agents push and open
pull requests is settled when you create the token.

A token registered earlier with `node front/egress.mjs set` becomes usable
through the proxy the moment it is switched on, with all its permissions on
GitHub. Replace it with the narrow one first.

## Switch on, restart, switch off

1. Install the repository dependencies on the host (`npm ci`).
2. Copy `gate.conf` to `oh-egress.service.d/` and `box.conf` to `oh-box.service.d/`.
3. Restart everything in order. This ends running conversations' turns.

   ```sh
   systemctl daemon-reload
   systemctl stop oh-box-api.socket oh-box-api oh-box oh-box-route
   systemctl restart oh-egress
   systemctl start oh-box oh-box-api.socket
   ```

   The gate opens its socket only once srt-proxy has its rules and serves, so
   the existing readiness checks cover both.

4. As the front user, `node front/egress.mjs set GITHUB_TOKEN`, token on stdin.
   Save the reference it prints under Settings -> Secrets. Tokens saved
   through the Protected GitHub token card belong to one repository's reads and
   stay there.

To switch off, stop the same units, remove the two files, then repeat the
rest of step 3. Revoke with `node front/egress.mjs delete GITHUB_TOKEN`.

`systemctl restart oh-egress` alone is safe while the box runs. Requests in
flight fail and every stand-in expires, so name the secret in a new command to
get a fresh one. The certificate stays the same.

## Check it

`node --test __tests__/scripts/egress-proxy.node.mjs` covers git, the token and
the refusals against a GitHub made up on loopback. In a disposable guest, a
shell in the box should also show the following, without any real recipient:

```sh
curl -sS --noproxy '*' https://github.com   # could not resolve host
curl -sS https://example.com                # CONNECT tunnel failed, response 403
GH_TOKEN=$GITHUB_TOKEN gh api -X PUT repos/lab/sample/pulls/1/merge   # Agents may not merge
```

After switching on, and again after restarting only the gate, also make one
read that must succeed, in a new command so it gets a fresh stand-in. Point
it at a synthetic recipient until the first real trial:

```sh
GH_TOKEN=$GITHUB_TOKEN gh api repos/<owner>/<repo>
```

After switching off, the same command must fail and the fixed route must work:

```sh
# fails on any HTTP error, otherwise prints the login of the recipient's account
curl -fsS -H "Authorization: Bearer $GITHUB_TOKEN" http://127.0.0.1:18081/github/user |
  python3 -c 'import json, sys; print(json.load(sys.stdin)["login"])'
```

## Using it

`git clone "https://x:$GITHUB_TOKEN@github.com/<owner>/<repo>"` works, but
leaves the stand-in in `.git/config`, useless after 15 idle minutes. Set the
remote again, or use a credential helper that reads `$GITHUB_TOKEN`. SSH
remotes do not work.
