// Disposable Linux VM only. Real Secret Service on the private lab bus.
// Never select a recipient by request data or send traffic off loopback.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { chmodSync, statSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { userInfo } from "node:os";
import { reply } from "./recipient.mjs";
import { listen, manage } from "../../../front/egress.mjs";
import { openOsKeychain } from "../../../scripts/mars-secret-store.mjs";

async function start() {
  if (
    process.platform !== "linux" ||
    userInfo().username !== "oh-lab" ||
    process.env.DBUS_SESSION_BUS_ADDRESS !== "unix:path=/run/oh-lab-bus/bus" ||
    process.env.HOME !== "/var/lib/oh-lab" ||
    statSync("/etc/oh-egress-lab-only").uid !== 0 ||
    statSync("/run/oh-lab-bus").uid !== process.getuid()
  )
    throw Error();
  process.umask(0o077);
  const store = openOsKeychain();
  // Full member runs register both slots through the ordinary trusted CLI.
  // In this mode restart must never provision or revive a deleted slot.
  const full = process.env.OH_LAB_FULL === "1";
  const slot = "canvas-egress-v1-GITHUB_TOKEN";
  if (!full && !store.read(slot))
    manage(
      store,
      "set",
      "GITHUB_TOKEN",
      "fixture-" + randomBytes(30).toString("hex"),
    );
  const expected = (name) =>
    JSON.parse(store.read("canvas-egress-v1-" + name))?.value;
  const pem = execFileSync(
    "/usr/bin/openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-subj",
      "/CN=localhost",
      "-addext",
      "subjectAltName=DNS:localhost",
      "-keyout",
      "-",
      "-out",
      "-",
      "-days",
      "1",
    ],
    { stdio: ["ignore", "pipe", "ignore"] },
  ).toString();
  const cert = pem.slice(pem.indexOf("-----BEGIN CERTIFICATE"));
  const recipient = https.createServer({ key: pem, cert }, async (req, res) => {
    try {
      let body = "";
      req.setEncoding("utf8");
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 1024 * 1024) throw Error();
      }
      const result = reply(req, body, expected, full);
      if (!result) return res.writeHead(403).end();
      res.end(JSON.stringify(result));
    } catch {
      res.writeHead(503).end();
    }
  });
  recipient.listen(0, "127.0.0.1");
  await once(recipient, "listening");
  const witness = http.createServer((_req, res) => res.writeHead(204).end());
  witness.listen(18082, "127.0.0.1");
  await once(witness, "listening");
  if (!full) {
    const { reference, value } = JSON.parse(store.read(slot));
    assert.ok(/^fixture-[0-9a-f]{60}$/.test(value));
    const refs = http.createServer((req, res) => {
      if (req.url !== "/fixture") {
        res.writeHead(404).end();
        return;
      }
      res.end(reference);
    });
    refs.listen("/run/oh-egress/fixture.sock");
    await once(refs, "listening");
    chmodSync("/run/oh-egress/fixture.sock", 0o660);
  }
  await listen("/run/oh-egress/gate.sock", store, {
    routes: full ? process.env.OH_EGRESS_TOKEN_ROUTES : undefined,
    repository: full ? process.env.OH_EGRESS_GITHUB_REPOSITORY : undefined,
    send: (options, callback) =>
      https.request(
        {
          ...options,
          headers: { ...options.headers, host: options.hostname },
          hostname: "127.0.0.1",
          port: recipient.address().port,
          servername: "localhost",
          ca: cert,
        },
        callback,
      ),
  });
}
start().catch(() => {
  console.error("Lab gate startup failed");
  process.exit(1);
});
