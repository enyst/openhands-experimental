# Readers don't see LLM Extra Headers (F33.reader-llm-headers)

Live run (control-openhands, member sign-in stand-in, agent-server from enyst/openhands-agent-server main), desktop.
A write member saved profile `headers-demo` with synthetic headers (`originator`, `chatgpt-account-id`) and activated it.

- `guest-add-profile-all.png`: Guest, Settings > LLM > Add LLM Profile > All. No Extra Headers field
  (`sdk-settings-llm.extra_headers` count 0, `sdk-settings-llm.temperature` count 1).
- `writer-edit-headers.png`: QA Writer, the profile's Edit > All. The field shows both headers.
- Server unchanged: a Guest cookie on `GET /api/profiles/headers-demo` and `GET /api/settings` still returns `extra_headers`.
