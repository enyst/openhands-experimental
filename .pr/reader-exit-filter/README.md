**Historical evidence.** The run below predates optional fallback. The earlier outage 503 and path-based log examples have been superseded. Current checks in `__tests__/scripts/front.test.ts` use a local synthetic server and mock decisions for fallback, positive holds, Guest reads, final event delivery, model capacity and bounded diagnostics. See the deployment runbook for current outcomes.

# Live run, 2026-12-17 (control-openhands, F33.reader-exit-filter)

Run: `control-openhands launch --new --sdk-path <enyst/openhands-agent-server main cdfd65e>`, sign-in stand-in with its own keyring, `trust`, agent keys `write` and `read`.
Model: `stand-in-model.py` on 127.0.0.1:18975 (Workers AI answer shape; `sk-synthetic` = secret), stored with `node auth/secrets.mjs set exit-filter-url` / `set exit-filter-token`.

```
front log: [canvas-auth] the exit filter is off: readers get agent-server answers unchecked. ...   (before the keyring entries)
front log: [canvas-auth] the exit filter checks what readers get, with 127.0.0.1:18975.          (after)

POST /api/profiles/leak-demo (write key) base_url=https://proxy.test/v1?key=sk-synthetic-0123456789abcdef  -> 201, activate -> 200
GET /api/settings  write key -> 200, base_url shown
GET /api/settings  read key  -> 503 {"error":{"code":"held_back","message":"This answer was held back from read access because it may carry a secret. A write member can see it."}}
GET /api/settings  Guest cookie -> 503
GET /api/conversations/count  read key -> 200
audit.jsonl: {"actor":null,"action":"exit_filter.held","where":"GET /api/settings","p":0.95}

/sockets/bash-events, write key and read key open; writer runs `echo hello-plain`, then `echo sk-synthetic-0123456789abcdef`
writer: BashCommand:plain | BashOutput:plain | BashCommand:secret | BashOutput:secret
reader: BashCommand:plain | BashOutput:plain | closed 1008 Held back from read access
audit.jsonl: {"action":"exit_filter.held","where":"WS /sockets/bash-events","p":0.95}

model stopped:
GET /api/conversations/count  read key  -> 503 {"error":{"code":"check_unavailable","message":"Read access is paused: the check on what readers get is not answering. Try again shortly."}}
GET /api/conversations/count  write key -> 200
audit.jsonl: {"action":"exit_filter.unavailable","where":"GET /api/conversations/count"}

model back, profile saved again without the token and activated: GET /api/settings read key -> 200
```

Screenshots: `guest-home.png` (Guest's Home opens while settings are held back), `guest-llm-settings.png` (Settings → LLM: `Failed to load profiles`, since the profile list carries the token too).

## After the first review (Codex), same run, 2026-12-17 10:12 UTC

```
exit-filter-url=https://evil.example/run -> front log: the exit filter is off: exit-filter-url must be https://api.cloudflare.com/… (Workers AI) or a model on this machine.
exit-filter-url=http://127.0.0.1:18975/run -> front log: the exit filter checks what readers get, with 127.0.0.1:18975.
bash-events again: writer gets all four events; reader gets the plain two, then 1008 Held back from read access
GET /api/settings read key (no token planted) -> 200
```

## Re-run on 8a44927 (optional fallback, page fields checked), 2026-12-17 10:42 UTC

`__tests__/scripts/`: 927 passed, 3 skipped. `control-openhands map check`: ok, 994 ids. Same run, current recipe:

```
read key GET /api/settings with planted base_url -> 503 held_back
audit held: {"transport":"http","scope":"agent","verdict":"secret","score":0.95} (no path in the line)
bash-events: reader gets the plain two events, then 1008 Held back from read access
model stopped: read key GET /api/settings -> 200 (permitted answer relayed: the documented outage gap)
model back, token removed: read key GET /api/settings -> 200
```
