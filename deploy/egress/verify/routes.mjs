// Offline VM preparation. Use the launcher's actual Agent Server prefix set
// and the member front's parser and router. Never start a server here.
import assert from "node:assert/strict";
import { buildConfig, parseArgs } from "../../../front/server.mjs";
import {
  buildRouteArgs,
  getLocalServiceRoutes,
} from "../../../scripts/dev-with-automation.mjs";
import { createRouter } from "../../../scripts/proxy-utils.mjs";

const server = "http://127.0.0.1:18083";
const routes = getLocalServiceRoutes({
  launchAgentServer: true,
  agentServerPort: 18083,
});
const args = buildRouteArgs(routes);
const editor = "http://127.0.0.1:18084";
const pages = "http://127.0.0.1:3001";
const config = buildConfig(
  parseArgs([...args, "--default", pages, "--route", "/editor=" + editor]),
);
const route = createRouter(config.routes);
for (const path of [
  ...routes.map(([prefix]) => prefix),
  "/api/conversations",
  "/sockets/events/fixture",
  "/server_info",
]) {
  assert.equal(route(path), server, path);
}
assert.equal(route("/editor/workspace"), editor);
assert.equal(config.defaultBackend, pages);
assert.ok(!route("/settings"));
for (const [prefix, origin] of routes)
  console.log("--route", prefix + "=" + origin);
