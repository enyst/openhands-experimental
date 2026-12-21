// @vitest-environment node
// These tests load `scripts/dev-safe.mjs`, which constructs file:// URLs
// relative to its own location via `new URL("../tools", import.meta.url)`.
// jsdom's URL constructor ignores file:// base URLs (it falls back to its
// document base, e.g. http://localhost:3000/), breaking that resolution;
// the Node environment has the standard WHATWG URL behavior that honors
// the file:// base.
import net from "node:net";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { server as mswServer } from "#/mocks/node";
import {
  assertPortsFree,
  buildSafeDevConfig,
  buildNpmScriptCommand,
  buildAgentServerCommand,
  buildAgentServerEnv,
  buildAgentServerTelemetryEnv,
  buildRuntimeServicesInfo,
  buildUvxConstraintsArgs,
  buildUvxPythonArgs,
  formatMissingUvxGuidance,
  formatMissingFrontendDependenciesGuidance,
  getMissingFrontendDependencyBins,
  validateFrontendDependencies,
  validateLocalAgentServerPath,
  findFreePort,
  findFreePorts,
  resolveExtensionsDir,
  resolveFrontendPort,
  UVX_CONSTRAINTS_FILE,
} from "../../scripts/dev-safe.mjs";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";

beforeAll(() => mswServer.close());
afterAll(() => mswServer.listen({ onUnhandledFrame: "bypass" }));

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

describe("findFreePort", () => {
  const servers: net.Server[] = [];

  afterEach(() => {
    // Clean up any servers we created
    for (const server of servers) {
      server.close();
    }
    servers.length = 0;
  });

  it("returns preferred port when available", async () => {
    // Port 9999 should be free (unlikely to be in use during tests)
    const port = await findFreePort(9999, "127.0.0.1");
    expect(port).toBe(9999);
  });

  it("falls back to OS-assigned port when preferred is busy", async () => {
    // Create a server that holds a port
    const busyPort = await new Promise<number>((resolve, reject) => {
      const server = net.createServer();
      server.listen(0, "127.0.0.1", () => {
        const addr = server.address();
        if (addr && typeof addr === "object") {
          servers.push(server);
          resolve(addr.port);
        } else {
          server.close();
          reject(new Error("Failed to get server address"));
        }
      });
    });

    // Now try to get that busy port
    const allocatedPort = await findFreePort(busyPort, "127.0.0.1");

    // Should get a different port since busyPort is taken
    expect(allocatedPort).not.toBe(busyPort);
    expect(typeof allocatedPort).toBe("number");
    expect(allocatedPort).toBeGreaterThan(0);
  });

  it("returns OS-assigned port when preferredPort is 0", async () => {
    const port = await findFreePort(0, "127.0.0.1");
    expect(typeof port).toBe("number");
    expect(port).toBeGreaterThan(0);
  });
});

describe("resolveFrontendPort", () => {
  const servers: net.Server[] = [];

  afterEach(() => {
    for (const server of servers) {
      server.close();
    }
    servers.length = 0;
  });

  // Hold a port the way another local app would: listening on `host`.
  // Resolves null when the host has no such address (e.g. IPv6 disabled).
  function holdPort(host: string): Promise<number | null> {
    return new Promise((resolve) => {
      const server = net.createServer();
      server.once("error", () => resolve(null));
      server.listen(0, host, () => {
        servers.push(server);
        resolve((server.address() as net.AddressInfo).port);
      });
    });
  }

  it("keeps the preferred port when nothing uses it", async () => {
    const preferred = await findFreePort(0);
    expect(await resolveFrontendPort(preferred)).toBe(preferred);
  });

  // The ingress proxies to `localhost`, so any listener that name can reach
  // would serve its app in place of Canvas. A bind probe on 127.0.0.1 alone
  // misses the IPv6 and (on macOS) the wildcard cases.
  it.for(["127.0.0.1", "0.0.0.0", "::1", "::"])(
    "falls back when another app listens on %s",
    async (host, { skip }) => {
      const taken = await holdPort(host);
      if (taken === null) return skip(`no ${host} on this host`);

      const port = await resolveFrontendPort(taken);

      expect(port).not.toBe(taken);
      expect(port).toBeGreaterThan(0);
    },
  );

  it("never returns a port reserved for another launcher service", async () => {
    const reserved = await findFreePort(0);

    const port = await resolveFrontendPort(reserved, {
      reservedPorts: [reserved],
    });

    expect(port).not.toBe(reserved);
    expect(port).toBeGreaterThan(0);
  });

  // On Linux a wildcard bind (docker runtime mode, --host 0.0.0.0) fails while
  // another app holds the port on any single address, so the probe has to use
  // the host the frontend really binds.
  it("returns a port the frontend can bind on its bind host", async ({
    skip,
  }) => {
    const taken = await holdPort("127.0.0.2");
    if (taken === null) return skip("no 127.0.0.2 on this host");

    const port = await resolveFrontendPort(taken, { bindHost: "0.0.0.0" });

    const server = net.createServer();
    servers.push(server);
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, "0.0.0.0", resolve);
    });
    expect(server.listening).toBe(true);
  });
});

describe("findFreePorts", () => {
  const servers: net.Server[] = [];

  afterEach(() => {
    for (const server of servers) {
      server.close();
    }
    servers.length = 0;
  });

  it("allocates all requested ports when all preferred are available", async () => {
    // Use high ports unlikely to be in use
    const result = await findFreePorts([
      { name: "portA", preferred: 19891 },
      { name: "portB", preferred: 19892 },
    ]);

    // Check ports are valid - they may be the preferred or fallbacks
    expect(typeof result.portA).toBe("number");
    expect(result.portA).toBeGreaterThan(0);
    expect(typeof result.portB).toBe("number");
    expect(result.portB).toBeGreaterThan(0);
    // Ports should be different
    expect(result.portA).not.toBe(result.portB);
  });

  it("returns unique ports for each name", async () => {
    // Use preferred: 0 to get OS-assigned ports
    const result = await findFreePorts([
      { name: "port1", preferred: 0 },
      { name: "port2", preferred: 0 },
      { name: "port3", preferred: 0 },
    ]);

    const ports = [result.port1, result.port2, result.port3];
    const uniquePorts = new Set(ports);

    expect(uniquePorts.size).toBe(3);
    for (const port of ports) {
      expect(typeof port).toBe("number");
      expect(port).toBeGreaterThan(0);
    }
  });

  it("falls back when preferred port is busy", async () => {
    // Create a server that holds a port
    const busyPort = await new Promise<number>((resolve, reject) => {
      const server = net.createServer();
      server.listen(0, "127.0.0.1", () => {
        const addr = server.address();
        if (addr && typeof addr === "object") {
          servers.push(server);
          resolve(addr.port);
        } else {
          server.close();
          reject(new Error("Failed to get server address"));
        }
      });
    });

    const result = await findFreePorts([
      { name: "busy", preferred: busyPort },
      { name: "free", preferred: 19800 }, // high port unlikely to be busy
    ]);

    // "busy" should get a different port since it's taken
    expect(result.busy).not.toBe(busyPort);
    expect(typeof result.busy).toBe("number");
    expect(result.busy).toBeGreaterThan(0);

    // "free" should get the requested port if available
    // (or a fallback if 19800 happens to be busy)
    expect(typeof result.free).toBe("number");
    expect(result.free).toBeGreaterThan(0);
  });
});

describe("assertPortsFree", () => {
  const servers: net.Server[] = [];

  afterEach(() => {
    for (const server of servers) {
      server.close();
    }
    servers.length = 0;
  });

  it("resolves when all ports are free", async () => {
    // High ports unlikely to be in use
    await expect(
      assertPortsFree([
        { name: "svc-a", port: 19700 },
        { name: "svc-b", port: 19701 },
      ]),
    ).resolves.toBeUndefined();
  });

  it("throws when a single port is busy", async () => {
    const busyPort = await new Promise<number>((resolve, reject) => {
      const server = net.createServer();
      server.listen(0, "127.0.0.1", () => {
        const addr = server.address();
        if (addr && typeof addr === "object") {
          servers.push(server);
          resolve(addr.port);
        } else {
          server.close();
          reject(new Error("Failed to get address"));
        }
      });
    });

    await expect(
      assertPortsFree([{ name: "agent-server", port: busyPort }]),
    ).rejects.toThrow(/agent-server.*port/i);
  });

  it("names all busy ports in the error message", async () => {
    const [portA, portB] = await Promise.all(
      [0, 0].map(
        () =>
          new Promise<number>((resolve, reject) => {
            const server = net.createServer();
            server.listen(0, "127.0.0.1", () => {
              const addr = server.address();
              if (addr && typeof addr === "object") {
                servers.push(server);
                resolve(addr.port);
              } else {
                server.close();
                reject(new Error("Failed to get address"));
              }
            });
          }),
      ),
    );

    await expect(
      assertPortsFree([
        { name: "ingress", port: portA },
        { name: "vite", port: portB },
      ]),
    ).rejects.toThrow(/ingress.*vite|vite.*ingress/is);
  });
});

describe("frontend dependency preflight", () => {
  let tempRoot: string | null = null;

  afterEach(() => {
    if (tempRoot) {
      rmSync(tempRoot, { recursive: true, force: true });
      tempRoot = null;
    }
  });

  function makeTempRoot(): string {
    tempRoot = mkdtempSync(path.join(tmpdir(), "frontend-deps-"));
    return tempRoot;
  }

  function writeBin(root: string, name: string): void {
    const binDir = path.join(root, "node_modules", ".bin");
    mkdirSync(binDir, { recursive: true });
    writeFileSync(path.join(binDir, name), "#!/bin/sh\n");
  }

  it("reports required npm binaries when node_modules has not been installed", () => {
    const root = makeTempRoot();

    expect(getMissingFrontendDependencyBins(root, "linux")).toEqual([
      "cross-env",
      "react-router",
    ]);
  });

  it("passes when required npm binary shims exist", () => {
    const root = makeTempRoot();
    writeBin(root, "cross-env");
    writeBin(root, "react-router");

    expect(getMissingFrontendDependencyBins(root, "linux")).toEqual([]);
    expect(() => validateFrontendDependencies(root, "linux")).not.toThrow();
  });

  it("accepts Windows command shims", () => {
    const root = makeTempRoot();
    writeBin(root, "cross-env.cmd");
    writeBin(root, "react-router.cmd");

    expect(getMissingFrontendDependencyBins(root, "win32")).toEqual([]);
  });

  it("formats an actionable npm ci message", () => {
    const guidance = formatMissingFrontendDependenciesGuidance(
      ["cross-env"],
      "/workspace/project/agent-canvas",
    );

    expect(guidance).toContain("Frontend dependencies are not installed");
    expect(guidance).toContain("Missing npm binaries: cross-env");
    expect(guidance).toContain("npm ci");
    expect(guidance).toContain("/workspace/project/agent-canvas");
  });
});

describe("formatMissingUvxGuidance", () => {
  it("includes install, PATH, README, and fallback workflow hints", () => {
    const guidance = formatMissingUvxGuidance(
      "/workspace/project/agent-canvas",
    );

    expect(guidance).toContain(
      "curl -LsSf https://astral.sh/uv/install.sh | sh",
    );
    expect(guidance).toContain('export PATH="$HOME/.local/bin:$PATH"');
    expect(guidance).toContain("command -v uvx");
    expect(guidance).toContain(
      path.join("/workspace/project/agent-canvas", "README.md"),
    );
    expect(guidance).toContain(
      "https://docs.astral.sh/uv/getting-started/installation/",
    );
    expect(guidance).toContain("npm run dev:frontend");
    expect(guidance).toContain("npm run dev:mock");
  });
});

describe("buildAgentServerTelemetryEnv", () => {
  const agentServerConfig = {
    cwd: "/tmp/cwd",
    backendPort: 18000,
    tmuxTmpDir: "/tmp/tmux",
    stateDir: "/tmp/state",
    conversationsPath: "/tmp/conversations",
    workspacesPath: "/tmp/workspaces",
    bashEventsDir: "/tmp/bash-events",
    vscodePort: 19000,
    vscodeBasePath: "/vscode",
    secretKey: "secret",
    sessionApiKey: "session",
    backendBaseUrl: "http://127.0.0.1:18000",
    backendHost: "127.0.0.1:18000",
    workingDir: "/tmp/workspaces",
    canvasToolsDir: "/tmp/tools",
    extensionsDir: "/tmp/node_modules/@openhands/extensions",
  };

  it("configures PostHog telemetry by default without seeding consent", () => {
    expect(buildAgentServerTelemetryEnv({})).toEqual({
      OH_TELEMETRY_EXPORTER: "posthog",
      OH_TELEMETRY_POSTHOG_API_KEY:
        "phc_kBtz5nKmxVRRQ7HtPwr2QX9eMC5j65zE86QKocVNwb4U",
      OH_TELEMETRY_POSTHOG_HOST: "https://us.i.posthog.com",
    });
  });

  it("prefers explicit agent-server telemetry settings", () => {
    expect(
      buildAgentServerTelemetryEnv({
        OH_TELEMETRY_EXPORTER: "http",
        OH_TELEMETRY_CONSENT: "denied",
        OH_TELEMETRY_POSTHOG_API_KEY: "phc_agent",
        OH_TELEMETRY_POSTHOG_HOST: "https://agent.example",
        VITE_POSTHOG_API_KEY: "phc_frontend",
        VITE_POSTHOG_HOST: "https://frontend.example",
      }),
    ).toEqual({
      OH_TELEMETRY_EXPORTER: "http",
      OH_TELEMETRY_CONSENT: "denied",
      OH_TELEMETRY_POSTHOG_API_KEY: "phc_agent",
      OH_TELEMETRY_POSTHOG_HOST: "https://agent.example",
    });
  });

  it("uses frontend telemetry settings when agent-server settings are absent", () => {
    expect(
      buildAgentServerTelemetryEnv({
        VITE_POSTHOG_API_KEY: "phc_frontend",
        VITE_POSTHOG_HOST: "https://frontend.example",
      }),
    ).toEqual({
      OH_TELEMETRY_EXPORTER: "posthog",
      OH_TELEMETRY_POSTHOG_API_KEY: "phc_frontend",
      OH_TELEMETRY_POSTHOG_HOST: "https://frontend.example",
    });
  });

  it("maps frontend do-not-track to the agent-server kill switch", () => {
    expect(buildAgentServerTelemetryEnv({ VITE_DO_NOT_TRACK: "1" })).toEqual({
      DO_NOT_TRACK: "1",
    });
  });

  it("includes telemetry defaults in the full agent-server environment", () => {
    const env = buildAgentServerEnv(agentServerConfig, { env: {} });

    expect(env).toMatchObject({
      OH_TELEMETRY_EXPORTER: "posthog",
    });
    expect(env).not.toHaveProperty("OH_SESSION_API_KEYS_0");
  });

  it("forwards configured Docker conversation runtime settings", () => {
    const configured = buildAgentServerEnv(agentServerConfig, {
      env: {
        OH_CONVERSATION_RUNTIME: "docker",
        OH_CONVERSATION_IMAGE: "agent-server:test",
        OH_CONVERSATION_IMAGE_HAS_BROWSER: "true",
        OH_CONVERSATION_CONTAINER_MEMORY: "2g",
        OH_CONVERSATION_CONTAINER_CPUS: "1",
        OH_CONVERSATION_CONTAINER_PIDS_LIMIT: "256",
        OH_CONVERSATION_CONTAINER_STARTUP_TIMEOUT: "180",
      },
    });

    expect(configured).toMatchObject({
      OH_CONVERSATION_RUNTIME: "docker",
      OH_CONVERSATION_IMAGE: "agent-server:test",
      OH_CONVERSATION_IMAGE_HAS_BROWSER: "true",
      OH_CONVERSATION_CONTAINER_MEMORY: "2g",
      OH_CONVERSATION_CONTAINER_CPUS: "1",
      OH_CONVERSATION_CONTAINER_PIDS_LIMIT: "256",
      OH_CONVERSATION_CONTAINER_STARTUP_TIMEOUT: "180",
    });
    expect(
      buildAgentServerEnv(agentServerConfig, { env: {} }),
    ).not.toHaveProperty("OH_CONVERSATION_RUNTIME");
  });

  it("turns the browser off on the agent-server when browser tools are disabled", () => {
    expect(
      buildAgentServerEnv(agentServerConfig, {
        env: { VITE_ENABLE_BROWSER_TOOLS: "false" },
      }),
    ).toMatchObject({ OH_ENABLE_BROWSER: "false" });
    expect(
      buildAgentServerEnv(agentServerConfig, { env: {} }),
    ).not.toHaveProperty("OH_ENABLE_BROWSER");
  });

  it("points the agent-server at the installed extensions package", () => {
    expect(
      buildAgentServerEnv(agentServerConfig, { env: {} }).EXTENSIONS_PATH,
    ).toBe("/tmp/node_modules/@openhands/extensions");
    expect(
      buildAgentServerEnv(agentServerConfig, {
        env: { EXTENSIONS_PATH: "/custom/extensions" },
      }).EXTENSIONS_PATH,
    ).toBe("/custom/extensions");
    expect(
      buildAgentServerEnv(
        { ...agentServerConfig, extensionsDir: null },
        { env: {} },
      ),
    ).not.toHaveProperty("EXTENSIONS_PATH");
  });

  it("resolves the extensions package that ships the public skills", () => {
    const dir = resolveExtensionsDir();

    expect(dir).not.toBeNull();
    expect(existsSync(path.join(dir as string, "skills"))).toBe(true);
  });

  it("keeps an explicit OH_ENABLE_BROWSER when browser tools are disabled", () => {
    expect(
      buildAgentServerEnv(agentServerConfig, {
        env: { VITE_ENABLE_BROWSER_TOOLS: "false", OH_ENABLE_BROWSER: "true" },
      }),
    ).toMatchObject({ OH_ENABLE_BROWSER: "true" });
  });
});

describe("buildAgentServerCommand", () => {
  const { repo: FORK, ref: FORK_REF } = (
    JSON.parse(
      readFileSync(path.join(repoRoot, "config", "defaults.json"), "utf-8"),
    ) as { agentServerSource: { repo: string; ref: string } }
  ).agentServerSource;

  it("installs the pinned fork commit by default", () => {
    // No PyPI release takes the front's sign-in tokens, so the default is
    // the fork at the commit config/defaults.json pins, from GitHub's source
    // archive (uv's git client cannot fetch a SHA-256 repository).
    const cmd = buildAgentServerCommand({}, "uv 0.6.5");
    const archive = `${FORK}/archive/${FORK_REF}.tar.gz`;
    const pkg = (name: string) => `${name} @ ${archive}#subdirectory=${name}`;

    expect(cmd.command).toBe("uvx");
    expect(cmd.args).toEqual([
      "--python",
      ">=3.12,<3.15",
      "--from",
      pkg("openhands-agent-server"),
      "--with",
      pkg("openhands-sdk"),
      "--with",
      pkg("openhands-tools"),
      "--with",
      pkg("openhands-workspace"),
      "--with",
      "posthog>=6,<7",
      "agent-server",
      "--import-modules",
      "canvas_ui_tool",
    ]);
    expect(cmd.source).toBe(`git (${FORK_REF.slice(0, 12)}, default)`);
  });

  it("uses specific PyPI version when OH_AGENT_SERVER_VERSION is set with all packages pinned", () => {
    const cmd = buildAgentServerCommand({ OH_AGENT_SERVER_VERSION: "1.18.0" });

    expect(cmd.command).toBe("uvx");
    // Uses --from syntax because executable name (agent-server) differs from package name (openhands-agent-server)
    // All SDK packages are pinned to the same version
    expect(cmd.args).toEqual([
      "--python",
      ">=3.12,<3.15",
      "--from",
      "openhands-agent-server==1.18.0",
      "--with",
      "openhands-sdk==1.18.0",
      "--with",
      "openhands-tools==1.18.0",
      "--with",
      "openhands-workspace==1.18.0",
      "--with",
      "posthog>=6,<7",
      "agent-server",
      "--import-modules",
      "canvas_ui_tool",
    ]);
    expect(cmd.source).toBe("PyPI (1.18.0)");
  });

  it("uses git ref with subdirectory syntax for monorepo", () => {
    const cmd = buildAgentServerCommand({
      OH_AGENT_SERVER_GIT_REF: "feature-branch",
    });

    expect(cmd.command).toBe("uvx");
    expect(cmd.args).toEqual([
      "--python",
      ">=3.12,<3.15",
      "--reinstall",
      "--from",
      "openhands-agent-server @ https://github.com/enyst/openhands-agent-server/archive/feature-branch.tar.gz#subdirectory=openhands-agent-server",
      "--with",
      "openhands-sdk @ https://github.com/enyst/openhands-agent-server/archive/feature-branch.tar.gz#subdirectory=openhands-sdk",
      "--with",
      "openhands-tools @ https://github.com/enyst/openhands-agent-server/archive/feature-branch.tar.gz#subdirectory=openhands-tools",
      "--with",
      "openhands-workspace @ https://github.com/enyst/openhands-agent-server/archive/feature-branch.tar.gz#subdirectory=openhands-workspace",
      "--with",
      "posthog>=6,<7",
      "agent-server",
      "--import-modules",
      "canvas_ui_tool",
    ]);
    expect(cmd.source).toBe("git (feature-branch)");
  });

  it("uses git ref for commit SHA", () => {
    const cmd = buildAgentServerCommand({ OH_AGENT_SERVER_GIT_REF: "abc1234" });

    expect(cmd.command).toBe("uvx");
    expect(cmd.args).toEqual([
      "--python",
      ">=3.12,<3.15",
      "--reinstall",
      "--from",
      "openhands-agent-server @ https://github.com/enyst/openhands-agent-server/archive/abc1234.tar.gz#subdirectory=openhands-agent-server",
      "--with",
      "openhands-sdk @ https://github.com/enyst/openhands-agent-server/archive/abc1234.tar.gz#subdirectory=openhands-sdk",
      "--with",
      "openhands-tools @ https://github.com/enyst/openhands-agent-server/archive/abc1234.tar.gz#subdirectory=openhands-tools",
      "--with",
      "openhands-workspace @ https://github.com/enyst/openhands-agent-server/archive/abc1234.tar.gz#subdirectory=openhands-workspace",
      "--with",
      "posthog>=6,<7",
      "agent-server",
      "--import-modules",
      "canvas_ui_tool",
    ]);
    expect(cmd.source).toBe("git (abc1234)");
  });

  it("git ref takes precedence over version", () => {
    const cmd = buildAgentServerCommand({
      OH_AGENT_SERVER_VERSION: "1.18.0",
      OH_AGENT_SERVER_GIT_REF: "feature-branch",
    });

    expect(cmd.command).toBe("uvx");
    expect(cmd.args).toContain("--from");
    expect(cmd.args).toContain(
      "openhands-agent-server @ https://github.com/enyst/openhands-agent-server/archive/feature-branch.tar.gz#subdirectory=openhands-agent-server",
    );
    expect(cmd.args).not.toContain("openhands-agent-server==1.18.0");
  });

  it("uses local path with editable workspace packages when OH_AGENT_SERVER_LOCAL_PATH is set", () => {
    const sdk = "/abs/path/to/software-agent-sdk";
    const cmd = buildAgentServerCommand({ OH_AGENT_SERVER_LOCAL_PATH: sdk });

    expect(cmd.command).toBe("uvx");
    expect(cmd.args).toEqual([
      "--python",
      ">=3.12,<3.15",
      "--reinstall",
      "--from",
      path.join(sdk, "openhands-agent-server"),
      "--with-editable",
      path.join(sdk, "openhands-sdk"),
      "--with-editable",
      path.join(sdk, "openhands-tools"),
      "--with-editable",
      path.join(sdk, "openhands-workspace"),
      "--with",
      "posthog>=6,<7",
      "agent-server",
      "--import-modules",
      "canvas_ui_tool",
    ]);
    expect(cmd.source).toBe(`local (${sdk})`);
  });

  it("local path takes precedence over git ref and version", () => {
    const sdk = "/abs/path/to/software-agent-sdk";
    const cmd = buildAgentServerCommand({
      OH_AGENT_SERVER_LOCAL_PATH: sdk,
      OH_AGENT_SERVER_GIT_REF: "feature-branch",
      OH_AGENT_SERVER_VERSION: "1.18.0",
    });

    expect(cmd.source).toBe(`local (${sdk})`);
    expect(cmd.args).toContain(path.join(sdk, "openhands-agent-server"));
    expect(cmd.args).not.toContain(
      "openhands-agent-server @ https://github.com/enyst/openhands-agent-server/archive/feature-branch.tar.gz#subdirectory=openhands-agent-server",
    );
    expect(cmd.args).not.toContain("openhands-agent-server==1.18.0");
  });

  it("passes --import-modules to the agent-server, after the executable, in every source mode", () => {
    // The flag must sit after "agent-server" so uvx hands it to the server
    // instead of parsing it itself. tools/canvas_ui_tool.py documents why the
    // module has to be imported before any conversation is created.
    const variants = [
      {},
      { OH_AGENT_SERVER_VERSION: "1.18.0" },
      { OH_AGENT_SERVER_GIT_REF: "feature-branch" },
      { OH_AGENT_SERVER_LOCAL_PATH: "/abs/path/to/software-agent-sdk" },
    ];
    for (const env of variants) {
      const { args } = buildAgentServerCommand(env);
      const executable = args.indexOf("agent-server");
      expect(executable).toBeGreaterThan(-1);
      expect(args.slice(executable + 1)).toEqual([
        "--import-modules",
        "canvas_ui_tool",
      ]);
    }
  });

  it("runs OH_AGENT_SERVER_COMMAND as given, with no uvx or Python options", () => {
    const cmd = buildAgentServerCommand({
      OH_AGENT_SERVER_COMMAND: '["mix", "actor_box.serve", "--no-halt"]',
    });

    expect(cmd.command).toBe("mix");
    expect(cmd.args).toEqual(["actor_box.serve", "--no-halt"]);
    expect(cmd.args).not.toContain("--import-modules");
    expect(cmd.source).toBe("command (mix actor_box.serve --no-halt)");
    expect(cmd.cwd).toBeUndefined();
  });

  it("OH_AGENT_SERVER_COMMAND takes precedence over local path, git ref and version", () => {
    const cmd = buildAgentServerCommand({
      OH_AGENT_SERVER_COMMAND: '["./server"]',
      OH_AGENT_SERVER_LOCAL_PATH: "/abs/path/to/software-agent-sdk",
      OH_AGENT_SERVER_GIT_REF: "feature-branch",
      OH_AGENT_SERVER_VERSION: "1.18.0",
    });

    expect(cmd.command).toBe("./server");
    expect(cmd.args).toEqual([]);
  });

  it.each([
    "mix actor_box.serve",
    "[]",
    '[""]',
    '["mix", 1]',
    '{"command": "mix"}',
  ])("rejects OH_AGENT_SERVER_COMMAND=%s", (value) => {
    expect(() =>
      buildAgentServerCommand({ OH_AGENT_SERVER_COMMAND: value }),
    ).toThrow(/must be a JSON array of non-empty strings/);
  });

  it("runs the command in OH_AGENT_SERVER_COMMAND_DIR", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "server-dir-"));
    try {
      const cmd = buildAgentServerCommand({
        OH_AGENT_SERVER_COMMAND: '["mix", "actor_box.serve"]',
        OH_AGENT_SERVER_COMMAND_DIR: dir,
      });
      expect(cmd.cwd).toBe(dir);
      expect(cmd.source).toBe(`command (mix actor_box.serve in ${dir})`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects a relative or missing OH_AGENT_SERVER_COMMAND_DIR", () => {
    const command = '["mix", "actor_box.serve"]';
    expect(() =>
      buildAgentServerCommand({
        OH_AGENT_SERVER_COMMAND: command,
        OH_AGENT_SERVER_COMMAND_DIR: "actor-box",
      }),
    ).toThrow(/must be an absolute path/);
    expect(() =>
      buildAgentServerCommand({
        OH_AGENT_SERVER_COMMAND: command,
        OH_AGENT_SERVER_COMMAND_DIR: path.join(tmpdir(), "no-such-dir-oh"),
      }),
    ).toThrow(/is not a directory/);
  });

  it("rejects relative OH_AGENT_SERVER_LOCAL_PATH", () => {
    expect(() =>
      buildAgentServerCommand({
        OH_AGENT_SERVER_LOCAL_PATH: "./software-agent-sdk",
      }),
    ).toThrow(/must be an absolute path/);
  });
});

describe("buildUvxConstraintsArgs", () => {
  it("points uvx at the constraints file that ships with the launcher", () => {
    expect(buildUvxConstraintsArgs({}, "uv 0.13.12 (abc 2026-11-20)")).toEqual([
      "--constraints",
      path.join(repoRoot, "config", "python-constraints.txt"),
    ]);
    expect(existsSync(UVX_CONSTRAINTS_FILE)).toBe(true);
  });

  it("leaves the user's own UV_CONSTRAINT file in charge", () => {
    // --constraints on the command line would outrank the variable.
    expect(
      buildUvxConstraintsArgs({ UV_CONSTRAINT: "/tmp/mine.txt" }, "uv 0.13.12"),
    ).toEqual([]);
  });

  it.each([
    ["uv 0.6.4 (older than the flag)", []],
    ["uv 0.6.5", ["--constraints", UVX_CONSTRAINTS_FILE]],
    ["uv 1.0.0", ["--constraints", UVX_CONSTRAINTS_FILE]],
    ["", []],
  ])("passes the flag only to a uv that accepts it: %j", (uvVersion, args) => {
    expect(buildUvxConstraintsArgs({}, uvVersion)).toEqual(args);
  });

  it.each([
    {},
    { OH_AGENT_SERVER_VERSION: "1.18.0" },
    { OH_AGENT_SERVER_GIT_REF: "feature-branch" },
    { OH_AGENT_SERVER_LOCAL_PATH: "/abs/path/to/software-agent-sdk" },
  ])("does not hold another agent-server source to the file: %j", (env) => {
    // The file is resolved for the PyPI release only; uvx finds no
    // solution when it is combined with any other version.
    expect(buildAgentServerCommand(env, "uv 0.13.12").args).not.toContain(
      "--constraints",
    );
  });
});

describe("buildUvxPythonArgs", () => {
  const defaults = JSON.parse(
    readFileSync(
      path.resolve(
        path.dirname(fileURLToPath(import.meta.url)),
        "../../config/defaults.json",
      ),
      "utf-8",
    ),
  ) as { python: { uvxRequest: string } };

  it("requests the Python range from config/defaults.json by default", () => {
    // Without it uvx downloads the newest CPython on a machine that has none,
    // which fails until the SDK's compiled dependencies ship wheels for it
    // (#18654).
    expect(defaults.python.uvxRequest).toBe(">=3.12,<3.15");
    expect(buildUvxPythonArgs({})).toEqual([
      "--python",
      defaults.python.uvxRequest,
    ]);
  });

  it("leaves the interpreter choice to uv when UV_PYTHON is set", () => {
    // An explicit --python would outrank uv's own variable.
    expect(buildUvxPythonArgs({ UV_PYTHON: "3.13" })).toEqual([]);
    // No uv version, so no --constraints either (see buildUvxConstraintsArgs).
    const { args } = buildAgentServerCommand({ UV_PYTHON: "3.13" }, "");
    expect(args).not.toContain("--python");
    expect(args[0]).toBe("--from");
  });
});

describe("validateLocalAgentServerPath", () => {
  it("passes when all four workspace packages exist", () => {
    const tmp = mkdtempSync(path.join(tmpdir(), "sdk-"));
    try {
      for (const subdir of [
        "openhands-agent-server",
        "openhands-sdk",
        "openhands-tools",
        "openhands-workspace",
      ]) {
        mkdirSync(path.join(tmp, subdir));
      }
      expect(() => validateLocalAgentServerPath(tmp)).not.toThrow();
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("throws when the path does not exist", () => {
    expect(() =>
      validateLocalAgentServerPath("/definitely/does/not/exist/sdk"),
    ).toThrow(/does not exist/);
  });

  it("throws when a workspace package subdirectory is missing", () => {
    const tmp = mkdtempSync(path.join(tmpdir(), "sdk-"));
    try {
      mkdirSync(path.join(tmp, "openhands-agent-server"));
      mkdirSync(path.join(tmp, "openhands-sdk"));
      mkdirSync(path.join(tmp, "openhands-tools"));
      // openhands-workspace is intentionally absent
      expect(() => validateLocalAgentServerPath(tmp)).toThrow(
        /openhands-workspace/,
      );
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("throws when given a relative path", () => {
    expect(() => validateLocalAgentServerPath("./sdk")).toThrow(
      /must be an absolute path/,
    );
  });
});

describe("buildSafeDevConfig", () => {
  it("builds isolated default paths and ports", () => {
    const cwd = "/workspace/project/agent-canvas";

    const config = buildSafeDevConfig(cwd, {});

    expect(config.backendPort).toBe(18000);
    expect(config.vscodePort).toBe(18001);
    expect(config.backendBaseUrl).toBe("http://127.0.0.1:18000");
    expect(config.backendHost).toBe("127.0.0.1:18000");
    expect(config.workingDir).toBe(config.workspacesPath);
    expect(config.stateDir).toBe(
      path.join(homedir(), ".openhands", "agent-canvas"),
    );
    expect(config.tmuxTmpDir).toBe(path.join(config.stateDir, "tmux"));
    expect(config.conversationsPath).toBe(
      path.join(config.stateDir, "dev_conversations"),
    );
    expect(config.workspacesPath).toBe(
      path.join(config.stateDir, "workspaces"),
    );
    expect(config.bashEventsDir).toBe(
      path.join(config.stateDir, "bash_events"),
    );
  });

  it("honors environment overrides", () => {
    const cwd = "/workspace/project/agent-canvas";

    const config = buildSafeDevConfig(cwd, {
      OH_CANVAS_SAFE_BACKEND_PORT: "19000",
      OH_CANVAS_SAFE_VSCODE_PORT: "19010",
      OH_CANVAS_SAFE_STATE_DIR: ".tmp/dev-safe",
      VITE_WORKING_DIR: "/workspace/custom-repo",
    });

    expect(config.backendPort).toBe(19000);
    expect(config.vscodePort).toBe(19010);
    expect(config.backendBaseUrl).toBe("http://127.0.0.1:19000");
    expect(config.backendHost).toBe("127.0.0.1:19000");
    expect(config.stateDir).toBe(path.resolve(cwd, ".tmp", "dev-safe"));
    expect(config.workingDir).toBe("/workspace/custom-repo");
    // tmux socket dir defaults to <stateDir>/tmux.
    expect(config.tmuxTmpDir).toBe(path.join(config.stateDir, "tmux"));
  });

  it("honors TMUX_TMPDIR for hosts without socket-capable homes", () => {
    const config = buildSafeDevConfig("/workspace/project/agent-canvas", {
      TMUX_TMPDIR: "/tmp",
    });

    expect(config.tmuxTmpDir).toBe("/tmp");
  });
});

describe("buildNpmScriptCommand", () => {
  it("runs npm through cmd.exe on Windows even when npm_execpath is set", () => {
    // npm_execpath points to a path with spaces like
    // "C:\Program Files\nodejs\node_modules\npm\bin\npm-cli.js".
    // spawnService uses shell:true on Windows, so passing that path as an
    // argument causes cmd.exe to split on the space and fail with
    // "'C:\Program' is not recognized as an internal or external command".
    // The win32 branch must fire BEFORE the npm_execpath branch.
    const command = buildNpmScriptCommand(
      "dev:frontend",
      "win32",
      {
        ComSpec: "C:\\Windows\\System32\\cmd.exe",
        npm_execpath:
          "C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js",
        npm_node_execpath: "C:\\Program Files\\nodejs\\node.exe",
      },
      "C:\\Program Files\\nodejs\\node.exe",
    );

    expect(command).toEqual({
      command: "C:\\Windows\\System32\\cmd.exe",
      args: ["/d", "/s", "/c", "npm", "run", "dev:frontend"],
    });
  });

  it("reuses npm's own CLI path when available on POSIX", () => {
    const command = buildNpmScriptCommand(
      "dev:frontend",
      "linux",
      {
        npm_execpath: "/usr/lib/node_modules/npm/bin/npm-cli.js",
        npm_node_execpath: "/usr/bin/node",
      },
      "/fallback/node",
    );

    expect(command).toEqual({
      command: "/usr/bin/node",
      args: ["/usr/lib/node_modules/npm/bin/npm-cli.js", "run", "dev:frontend"],
    });
  });

  it("runs npm directly on POSIX platforms", () => {
    const command = buildNpmScriptCommand("dev:frontend", "linux", {});

    expect(command).toEqual({
      command: "npm",
      args: ["run", "dev:frontend"],
    });
  });

  it("runs npm through cmd.exe on Windows", () => {
    const command = buildNpmScriptCommand("dev:frontend", "win32", {
      ComSpec: "C:\\Windows\\System32\\cmd.exe",
    });

    expect(command).toEqual({
      command: "C:\\Windows\\System32\\cmd.exe",
      args: ["/d", "/s", "/c", "npm", "run", "dev:frontend"],
    });
  });

  it("falls back to cmd.exe when ComSpec is unavailable on Windows", () => {
    const command = buildNpmScriptCommand("dev:frontend", "win32", {});

    expect(command).toEqual({
      command: "cmd.exe",
      args: ["/d", "/s", "/c", "npm", "run", "dev:frontend"],
    });
  });
});

interface RuntimeServiceEntry {
  kind?: string;
  description?: string;
  url_from_agent?: string;
  api_prefix?: string;
  docs_url?: string;
  openapi_url?: string;
  auth_env_var?: string;
}
interface RuntimeServicesInfoShape {
  mode: string;
  agent_host_alias: string;
  services: {
    agent_server?: RuntimeServiceEntry;
    ingress?: RuntimeServiceEntry;
    frontend?: RuntimeServiceEntry;
    automation?: RuntimeServiceEntry;
  };
}

describe("buildRuntimeServicesInfo", () => {
  it("describes only the agent-server in a minimal dev-safe stack", () => {
    const info = buildRuntimeServicesInfo({
      mode: "dev:safe",
      agentServerPort: 18000,
    }) as RuntimeServicesInfoShape;
    expect(info).toEqual({
      mode: "dev:safe",
      agent_host_alias: "localhost",
      services: {
        agent_server: {
          description: expect.any(String),
          url_from_agent: "http://localhost:18000",
        },
      },
    });
  });

  it("includes ingress, frontend (vite), and automation entries when ports are provided", () => {
    const info = buildRuntimeServicesInfo({
      mode: "dev:automation",
      agentServerPort: 18000,
      ingressPort: 8000,
      frontendPort: 3001,
      automation: { port: 18001 },
    }) as RuntimeServicesInfoShape;
    expect(info.services.ingress?.url_from_agent).toBe("http://localhost:8000");
    expect(info.services.frontend).toMatchObject({
      kind: "vite",
      url_from_agent: "http://localhost:3001",
    });
    expect(info.services.frontend?.description).toMatch(/Vite dev server/i);
    expect(info.services.automation).toMatchObject({
      url_from_agent: "http://localhost:18001",
      api_prefix: "/api/automation",
      docs_url: "http://localhost:18001/api/automation/docs",
      openapi_url: "http://localhost:18001/api/automation/openapi.json",
      auth_env_var: "OPENHANDS_AUTOMATION_API_KEY",
    });
  });

  it("supports a custom agent host alias for remote setups", () => {
    const info = buildRuntimeServicesInfo({
      mode: "custom",
      agentHostAlias: "custom-host",
      agentServerPort: 8000,
      ingressPort: 8000,
      frontendPort: 3001,
      frontendKind: "static",
      automation: { port: 18001 },
    }) as RuntimeServicesInfoShape;
    // Agent-server URL is always localhost (the agent is *inside* it).
    expect(info.services.agent_server?.url_from_agent).toBe(
      "http://localhost:8000",
    );
    // Host-side services use the custom alias.
    expect(info.services.ingress?.url_from_agent).toBe(
      "http://custom-host:8000",
    );
    expect(info.services.frontend?.url_from_agent).toBe(
      "http://custom-host:3001",
    );
    // Static-mode description, not "Vite dev server".
    expect(info.services.frontend?.kind).toBe("static");
    expect(info.services.frontend?.description).toMatch(/Static-file server/i);
    expect(info.services.frontend?.description).not.toMatch(/Vite/i);
    expect(info.services.automation?.url_from_agent).toBe(
      "http://custom-host:18001",
    );
  });

  it("allows overriding the api prefix and auth env var", () => {
    const info = buildRuntimeServicesInfo({
      mode: "dev:custom",
      agentServerPort: 18000,
      automation: {
        port: 9000,
        apiPrefix: "/v2/auto",
        authEnvVar: "MY_KEY",
      },
    }) as RuntimeServicesInfoShape;
    expect(info.services.automation).toMatchObject({
      api_prefix: "/v2/auto",
      docs_url: "http://localhost:9000/v2/auto/docs",
      openapi_url: "http://localhost:9000/v2/auto/openapi.json",
      auth_env_var: "MY_KEY",
    });
  });

  it("omits the automation entry when none is provided", () => {
    const info = buildRuntimeServicesInfo({
      mode: "dev:safe",
      agentServerPort: 18000,
      ingressPort: 8000,
    }) as RuntimeServicesInfoShape;
    expect(info.services.automation).toBeUndefined();
  });

  it("omits the automation entry when the object lacks a port", () => {
    // A bare `{}` previously slipped through and produced
    // `http://localhost:undefined`; require the port explicitly.
    const info = buildRuntimeServicesInfo({
      mode: "dev:safe",
      agentServerPort: 18000,
      automation: {},
    }) as RuntimeServicesInfoShape;
    expect(info.services.automation).toBeUndefined();
  });

  it("throws when neither agentServerPort nor agentServerUrl is given", () => {
    expect(() =>
      buildRuntimeServicesInfo({
        mode: "dev:safe",
      }),
    ).toThrow(/agentServerPort or agentServerUrl is required/);
  });

  it("accepts the legacy vitePort alias for frontendPort", () => {
    // dev-safe.mjs's `main()` and some external callers still pass the
    // older option name; keep them working for one release.
    const info = buildRuntimeServicesInfo({
      mode: "dev:safe",
      agentServerPort: 18000,
      vitePort: 3001,
    }) as RuntimeServicesInfoShape;
    expect(info.services.frontend?.url_from_agent).toBe(
      "http://localhost:3001",
    );
  });
});
