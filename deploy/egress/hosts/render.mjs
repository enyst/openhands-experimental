// Render only public route metadata. The guest receives neither upstream
// address overrides nor tokens. Node independently enforces every grant.
import { pathToFileURL } from "node:url";
import { hostGrants } from "../../../front/host-grants.mjs";
import { validRepository } from "../../../front/github-reads.mjs";

export function render(raw, repository) {
  const routes = hostGrants(raw);
  if (
    !routes.length ||
    (repository !== undefined && !validRepository(repository))
  )
    throw Error("Missing or invalid guest routes");
  if (repository) routes.push({ host: "api.github.com" });
  const names = routes.map(({ host }) => host).join(" ");
  const rules = routes
    .map(({ host, path }, i) =>
      [
        "    acl s" + i + " ssl_fc_sni -m str " + host,
        "    acl h" + i + " req.hdr(host) -m str " + host,
        "    acl p" +
          i +
          " " +
          (path ? "url -m str " + path : "path_beg /repos/"),
      ].join("\n"),
    )
    .join("\n");
  const allow = routes
    .map((_, i) => "s" + i + " h" + i + " p" + i)
    .join(" or ");
  return {
    hosts: "127.0.0.1 localhost " + names + "\n::1 localhost\n",
    haproxy: `global
    maxconn 32
    ssl-default-bind-options ssl-min-ver TLSv1.2

defaults
    mode http
    timeout connect 3s
    timeout client 100s
    timeout server 95s
    timeout http-request 10s

frontend guest_https
    bind 127.0.0.1:443 ssl crt /run/credentials/oh-box-github.service/github.pem strict-sni alpn http/1.1
    http-request deny unless { method GET }
    http-request deny unless { req.hdr_cnt(host) eq 1 }
    http-request deny unless { req.hdr_cnt(authorization) eq 1 }
    http-request deny unless { req.hdr(authorization) -m reg ^(token|Bearer)[[:space:]]ohs1_[A-Za-z0-9_-]{43}$ }
${rules}
    http-request deny unless ${allow}
    default_backend approved_reads

backend approved_reads
    server gate /run/oh-egress/gate.sock
`,
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const target = process.argv[2];
  if (!["hosts", "haproxy"].includes(target))
    throw Error("Expected hosts or haproxy");
  process.stdout.write(
    render(
      process.env.OH_EGRESS_TOKEN_ROUTES,
      process.env.OH_EGRESS_GITHUB_REPOSITORY,
    )[target],
  );
}
