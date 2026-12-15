// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
  buildLocalServiceRouteArgs,
  parseArgs,
} from "../../scripts/dev-static.mjs";
import { buildFrontendEnv } from "../../scripts/static-build.mjs";

describe("dev-static CLI", () => {
  it.each([
    [["--host", "0.0.0.0"], "0.0.0.0"],
    [["-H", "::"], "::"],
  ])("parses an explicit bind host", (argv, expected) => {
    expect(parseArgs(argv).host).toBe(expected);
  });
});

describe("dev-static", () => {
  it("keeps reusable frontend builds free of session credentials", () => {
    const env = buildFrontendEnv(
      { viteWorkingDir: "/tmp/workspace" },
      { VITE_SESSION_API_KEY: "inherited-secret" },
    );

    expect(env.VITE_SESSION_API_KEY).toBe("");
    expect(env.VITE_WORKING_DIR).toBe("/tmp/workspace");
  });

  it("points every local proxy route at the IPv4 loopback, with no automation", () => {
    // Both backends bind to `0.0.0.0`, which only accepts IPv4, so a
    // `localhost` target strands the proxy on ::1 on Windows.
    const args = buildLocalServiceRouteArgs({
      agentServerPort: 18000,
      autoBackendPort: 18001,
    });

    expect(args).toContain("/server_info=http://127.0.0.1:18000");
    expect(args.join(" ")).not.toContain("/api/automation");
    expect(args.filter((arg: string) => arg.includes("localhost"))).toEqual([]);
  });
});
