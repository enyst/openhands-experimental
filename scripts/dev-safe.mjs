import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import net from "node:net";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

// buildRuntimeServicesInfo moved to its own dependency-free module so the
// Docker entrypoint can run it as a CLI. Re-exported below for back-compat
// (dev-with-automation.mjs and tests still import it from here).
import { buildRuntimeServicesInfo } from "./runtime-services-info.mjs";
import { loadSharedDefaults } from "./shared-defaults.mjs";

// ── Centralized config (single source of truth for versions, ports, etc.) ───
const __dev_safe_dirname = path.dirname(fileURLToPath(import.meta.url));
const SHARED_DEFAULTS = loadSharedDefaults(
  path.join(__dev_safe_dirname, "..", "config", "defaults.json"),
);

const DEFAULT_BACKEND_PORT = SHARED_DEFAULTS.ports.agentServer;
// Path prefix the bundled editor is served under. The same value has to reach
// agent-server (as OH_VSCODE_BASE_PATH, so openvscode-server is launched with
// --server-base-path and advertises the prefix) and the ingress route table,
// or the advertised URL and the route that serves it disagree.
export const VSCODE_BASE_PATH = SHARED_DEFAULTS.paths.vscodeBasePath;
const DEFAULT_AGENT_SERVER_PACKAGE = SHARED_DEFAULTS.packages.agentServer;
const AGENT_SERVER_GIT_REPO = SHARED_DEFAULTS.agentServerSource.repo;
const DEFAULT_AGENT_SERVER_GIT_REF = SHARED_DEFAULTS.agentServerSource.ref;
const LOCAL_AGENT_SERVER_SUBDIRS = [
  "openhands-agent-server",
  "openhands-sdk",
  "openhands-tools",
  "openhands-workspace",
];
const DEFAULT_AGENT_SERVER_TELEMETRY_POSTHOG_API_KEY =
  SHARED_DEFAULTS.telemetry.posthogApiKey;
const DEFAULT_AGENT_SERVER_TELEMETRY_POSTHOG_HOST =
  SHARED_DEFAULTS.telemetry.posthogHost;
const AGENT_SERVER_POSTHOG_CONSTRAINT = "posthog>=6,<7";
// Interpreter request passed to uvx for agent-server and automation; see
// buildUvxPythonArgs.
const DEFAULT_UVX_PYTHON_REQUEST = SHARED_DEFAULTS.python.uvxRequest;
const FRONTEND_REQUIRED_BINS = ["cross-env", "react-router"];

/**
 * Generate a cryptographically secure random API key.
 * Returns a 64-character hex string (256-bit).
 */
export function generateRandomApiKey() {
  return randomBytes(32).toString("hex");
}

// Where the OH_SECRET_KEY is persisted so dev mode and Docker mode share the
// same encryption key when both use ~/.openhands as their state directory.
// docker/entrypoint.sh reads and writes this same file, so whichever mode runs
// first generates the key and the other picks it up automatically.
//
// To rotate the key, delete this file and restart both modes. To pin a key
// explicitly, export OH_SECRET_KEY — that takes precedence over the file.
export const DEFAULT_SECRET_KEY_PATH = path.join(
  homedir(),
  ".openhands",
  "agent-canvas",
  "secret-key.txt",
);

// Cache so repeated lookups within a single process return the same key,
// keyed by file path so tests can use temp paths in isolation.
const persistedApiKeyCache = new Map();

/**
 * Load a persisted default API key, generating + persisting one if the file
 * doesn't exist yet.
 *
 * Best-effort: if the file can't be written (e.g. read-only home dir), we
 * fall back to an in-memory key for this process so dev still works -- the
 * key just won't survive a restart.
 *
 * @param {string} filePath - Where to read/write the key.
 * @param {string} label - Human-readable key label for warning messages.
 * @returns {string} The (hex) API key.
 */
export function getOrCreatePersistedApiKey(filePath, label = "API") {
  const cached = persistedApiKeyCache.get(filePath);
  if (cached) return cached;

  // Try to read an existing key.
  try {
    const existing = readFileSync(filePath, "utf8").trim();
    if (existing) {
      persistedApiKeyCache.set(filePath, existing);
      return existing;
    }
    // File exists but is empty -- treat as if missing and regenerate.
  } catch (error) {
    if (!isEnoentError(error)) {
      console.warn(
        `Could not read persisted ${label} API key from ${filePath}: ${error.message}. Regenerating.`,
      );
    }
  }

  // Generate and persist a new key.
  const newKey = generateRandomApiKey();
  try {
    mkdirSync(path.dirname(filePath), { recursive: true });
    writeFileSync(filePath, `${newKey}\n`, { mode: 0o600 });
  } catch (error) {
    console.warn(
      `Could not persist ${label} API key to ${filePath}: ${error.message}. Falling back to in-memory key (will not survive restarts).`,
    );
  }
  persistedApiKeyCache.set(filePath, newKey);
  return newKey;
}

/**
 * Clear the in-memory cache used by {@link getOrCreatePersistedApiKey}.
 * Intended for tests that swap the persisted file path between cases.
 */
export function resetPersistedSessionApiKeyCache() {
  persistedApiKeyCache.clear();
}

function isEnoentError(error) {
  return Boolean(
    (error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "ENOENT") ||
    /ENOENT/.test(String(error)),
  );
}

/**
 * Find a free port, preferring the specified port if available.
 *
 * Tries the preferred port first; if it's busy, falls back to letting
 * the OS assign any available port. This preserves predictable defaults
 * while gracefully handling port conflicts.
 *
 * **Note on race conditions:** There is a small window between when this
 * function checks port availability and when the calling service actually
 * binds to the port. During this window, another process could theoretically
 * grab the port. This is an accepted limitation of the "check-then-use"
 * approach. Callers (like agent-server) should handle EADDRINUSE gracefully.
 * For Vite, `strictPort: true` ensures a fast failure if this occurs.
 *
 * @param {number} preferredPort - The port to try first
 * @param {string} host - The host to bind to (default: "127.0.0.1")
 * @returns {Promise<number>} The actual port that was acquired
 */
export async function findFreePort(preferredPort, host = "127.0.0.1") {
  // If preferredPort is 0, skip the check and go straight to OS assignment
  if (preferredPort > 0) {
    const preferredAvailable = await tryPort(preferredPort, host);
    if (preferredAvailable) {
      return preferredPort;
    }
  }

  // Fall back to OS-assigned port
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, host, () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

/**
 * Check if a port is available by attempting to bind to it.
 *
 * @param {number} port - The port to check
 * @param {string} host - The host to bind to
 * @returns {Promise<boolean>} True if the port is available
 */
function tryPort(port, host = "127.0.0.1") {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.listen(port, host, () => {
      server.close(() => resolve(true));
    });
  });
}

/**
 * Assert that all listed ports are available, throwing a descriptive error if
 * any are already in use.
 *
 * Intended as a pre-flight check before spawning services so that a concurrent
 * agent-canvas instance is detected immediately rather than silently starting
 * on a different port.
 *
 * @param {Array<{name: string, port: number}>} portConfigs - Named port list
 * @param {string} [host]
 */
export async function assertPortsFree(portConfigs, host = "127.0.0.1") {
  const results = await Promise.all(
    portConfigs.map(async ({ name, port }) => ({
      name,
      port,
      free: await tryPort(port, host),
    })),
  );
  const busy = results.filter(({ free }) => !free);
  if (busy.length === 0) return;

  const lines = busy
    .map(({ name, port }) => `   • ${name}: port ${port}`)
    .join("\n");
  const error = new Error(
    `Cannot start: the following ports are already in use:\n\n${lines}\n\n` +
      `Another agent-canvas instance may already be running.\n` +
      `Stop it first, or override the occupied ports via environment variables (for ingress, --port <other> or PORT=<other>).`,
  );
  error.code = "EADDRINUSE";
  throw error;
}

/**
 * Find multiple free ports at once, each preferring its specified default.
 *
 * Allocates ports sequentially to avoid race conditions between checks.
 *
 * @param {Array<{name: string, preferred: number}>} portConfigs - Port configurations
 * @param {string} host - The host to bind to (default: "127.0.0.1")
 * @returns {Promise<Record<string, number>>} Map of name to actual port
 */
export async function findFreePorts(portConfigs, host = "127.0.0.1") {
  const result = {};
  const usedPorts = new Set();

  for (const { name, preferred } of portConfigs) {
    // Try preferred if not already taken by a previous allocation
    // Skip if preferred is 0 (means "any port") or already used
    if (preferred > 0 && !usedPorts.has(preferred)) {
      const available = await tryPort(preferred, host);
      if (available) {
        result[name] = preferred;
        usedPorts.add(preferred);
        continue;
      }
    }

    // Fall back to OS-assigned port, retrying if we get a collision
    let port;
    let attempts = 0;
    const maxAttempts = 100;
    do {
      port = await findFreePort(0, host);
      if (++attempts > maxAttempts) {
        throw new Error(
          `Could not allocate unique port for "${name}" after ${maxAttempts} attempts`,
        );
      }
    } while (usedPorts.has(port));

    result[name] = port;
    usedPorts.add(port);
  }

  return result;
}

/**
 * Resolve the internal frontend (Vite / static-server) port.
 *
 * Users reach the frontend through the ingress, so a taken preferred port is
 * not fatal: fall back to a free OS-assigned port instead. A port is taken
 * when another launcher service owns it, when it cannot be bound on the host
 * the frontend binds, or when anything answers on 127.0.0.1 or ::1. The
 * ingress proxies to `localhost`, which can resolve to either, and a bind
 * probe alone misses `::1` and (on macOS) wildcard listeners, which would then
 * serve another app in place of Canvas.
 *
 * @param {number} preferredPort - The port to try first
 * @param {{bindHost?: string, reservedPorts?: number[]}} [options]
 *   bindHost: the host the frontend binds; reservedPorts: ports owned by other
 *   launcher services
 * @returns {Promise<number>} The port the frontend should bind
 */
export async function resolveFrontendPort(
  preferredPort,
  { bindHost = "127.0.0.1", reservedPorts = [] } = {},
) {
  const answersOnLoopback = async (port) =>
    (
      await Promise.all([
        isPortBusy(port, "127.0.0.1"),
        isPortBusy(port, "::1"),
      ])
    ).includes(true);
  const isUsable = async (port) =>
    !reservedPorts.includes(port) &&
    (await tryPort(port, bindHost)) &&
    !(await answersOnLoopback(port));

  if (await isUsable(preferredPort)) return preferredPort;

  const maxAttempts = 100;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const port = await findFreePort(0, bindHost);
    if (await isUsable(port)) return port;
  }
  throw new Error(
    `Could not allocate a frontend port after ${maxAttempts} attempts`,
  );
}

export function formatMissingUvxGuidance(cwd = process.cwd()) {
  const readmePath = path.join(cwd, "README.md");

  return [
    "Failed to start uvx. Make sure uv is installed and on your PATH.",
    "",
    "To fix this:",
    "1. Install uv:",
    "   curl -LsSf https://astral.sh/uv/install.sh | sh",
    "2. Make sure the uv bin dir is on your PATH:",
    '   export PATH="$HOME/.local/bin:$PATH"',
    "   command -v uvx",
    "",
    "Need Windows or another install method? https://docs.astral.sh/uv/getting-started/installation/",
    `See the local Quickstart for details: ${readmePath}`,
    "",
    "Other options:",
    "- npm run dev:frontend   # use an already running backend",
    "- npm run dev:mock       # run the frontend with mock APIs",
  ].join("\n");
}

function npmBinCandidates(binName, platform = process.platform) {
  const candidates = [binName];
  if (platform === "win32") {
    candidates.push(`${binName}.cmd`, `${binName}.ps1`);
  }
  return candidates;
}

export function getMissingFrontendDependencyBins(
  cwd = process.cwd(),
  platform = process.platform,
) {
  const binDir = path.join(cwd, "node_modules", ".bin");
  return FRONTEND_REQUIRED_BINS.filter(
    (binName) =>
      !npmBinCandidates(binName, platform).some((candidate) =>
        existsSync(path.join(binDir, candidate)),
      ),
  );
}

export function formatMissingFrontendDependenciesGuidance(
  missingBins,
  cwd = process.cwd(),
) {
  const missingList = missingBins.join(", ");
  return [
    "Frontend dependencies are not installed or are incomplete.",
    "",
    `Missing npm binaries: ${missingList}`,
    "",
    "Run this from the repository root:",
    "  npm ci",
    "",
    `Repository root: ${cwd}`,
  ].join("\n");
}

export function validateFrontendDependencies(
  cwd = process.cwd(),
  platform = process.platform,
) {
  const missingBins = getMissingFrontendDependencyBins(cwd, platform);
  if (missingBins.length > 0) {
    throw new Error(
      formatMissingFrontendDependenciesGuidance(missingBins, cwd),
    );
  }
}

/**
 * Modules the agent-server imports at startup (`--import-modules`). They are
 * resolved from `tools/`, which `buildAgentServerEnv` exposes through
 * OH_EXTRA_PYTHON_PATH. Importing `canvas_ui_tool` eagerly registers the SDK's
 * builtin FinishTool so automation presets (openhands-automation >= 1.9.0) can
 * resolve it on the remote conversations they dispatch — see the note at the
 * bottom of tools/canvas_ui_tool.py.
 */
export const AGENT_SERVER_IMPORT_MODULES = "canvas_ui_tool";

/**
 * Build the `--python` arguments for a uvx-launched service.
 *
 * When no suitable interpreter is installed, uvx downloads the newest
 * CPython it knows, and the SDK's compiled dependencies lag each new
 * Python release by weeks. A fresh machine therefore failed to start as
 * soon as Python 3.15 shipped (#18654). Requesting a range makes uvx reuse
 * any installed interpreter inside it and otherwise download the newest
 * matching one. An explicit `--python` would outrank uv's own UV_PYTHON
 * variable, so it is omitted when UV_PYTHON is set.
 *
 * @param {Record<string, string | undefined>} env
 * @returns {string[]}
 */
export function buildUvxPythonArgs(env = process.env) {
  if (env.UV_PYTHON) {
    return [];
  }
  return ["--python", DEFAULT_UVX_PYTHON_REQUEST];
}

/**
 * Exact versions of every Python package the default agent-server and
 * automation launches install. Written by scripts/gen-python-constraints.mjs.
 */
export const UVX_CONSTRAINTS_FILE = path.join(
  __dev_safe_dirname,
  "..",
  "config",
  "python-constraints.txt",
);
// uvx accepts --constraints from uv 0.6.5 on; older versions reject the flag.
const MIN_UV_FOR_UVX_CONSTRAINTS = [0, 6, 5];
let warnedAboutOldUv = false;

function readUvVersion() {
  return spawnSync("uv", ["--version"], { encoding: "utf8" }).stdout ?? "";
}

/**
 * uvx arguments that hold a released agent-server or automation launch to the
 * versions in config/python-constraints.txt. Without them uvx resolves every
 * transitive dependency from PyPI again on each launch, so a new upstream
 * release changes what an installed Canvas runs (OpenHands/OpenHands#20321).
 *
 * `--constraints` would outrank uv's own UV_CONSTRAINT variable, so it is
 * omitted when UV_CONSTRAINT is set. It is also omitted, with a warning, when
 * uv is too old to accept it.
 *
 * @param {Record<string, string | undefined>} env
 * @param {string} uvVersion output of `uv --version`
 * @returns {string[]}
 */
export function buildUvxConstraintsArgs(
  env = process.env,
  uvVersion = readUvVersion(),
) {
  if (env.UV_CONSTRAINT) {
    return [];
  }
  const version = /(\d+)\.(\d+)\.(\d+)/.exec(uvVersion)?.slice(1).map(Number);
  if (!version) {
    return [];
  }
  const differs = version.findIndex(
    (part, i) => part !== MIN_UV_FOR_UVX_CONSTRAINTS[i],
  );
  if (
    differs !== -1 &&
    version[differs] < MIN_UV_FOR_UVX_CONSTRAINTS[differs]
  ) {
    if (!warnedAboutOldUv) {
      warnedAboutOldUv = true;
      console.warn(
        `uv ${version.join(".")} cannot pin backend dependencies (needs ` +
          `${MIN_UV_FOR_UVX_CONSTRAINTS.join(".")} or newer); starting with ` +
          "the newest published versions. Run `uv self update` to pin them.",
      );
    }
    return [];
  }
  return ["--constraints", UVX_CONSTRAINTS_FILE];
}

/**
 * Build the uvx command and arguments for running agent-server.
 *
 * Environment variables (highest precedence first):
 * - OH_AGENT_SERVER_COMMAND: Another implementation of the agent-server API,
 *   as a JSON array of strings (the program and its arguments), for example
 *   `["mix", "actor_box.serve"]`. It is started as given, with
 *   `--host HOST --port PORT` appended and no uvx or Python options, in
 *   OH_AGENT_SERVER_COMMAND_DIR (absolute) when set.
 * - OH_AGENT_SERVER_LOCAL_PATH: Absolute path to a software-agent-sdk checkout.
 *   Runs the local checkout via uvx with editable installs of the workspace
 *   packages (openhands-sdk, openhands-tools, openhands-workspace) so source
 *   edits are picked up without a manual reinstall. The agent-server itself
 *   is rebuilt from local source on each invocation (--reinstall).
 * - OH_AGENT_SERVER_GIT_REF: Git commit SHA or branch name
 * - OH_AGENT_SERVER_VERSION: Specific PyPI version (e.g., "1.66.0")
 *
 * If none are set, installs the fork at the commit pinned in
 * config/defaults.json (agentServerSource): the front needs an agent server
 * that takes its sign-in tokens, which no PyPI release does.
 *
 * UV_PYTHON, when set, replaces the default interpreter request (the
 * python.uvxRequest range in config/defaults.json) given to uvx.
 *
 * Only the default release is held to config/python-constraints.txt (see
 * buildUvxConstraintsArgs): the file is resolved for that release, and uvx
 * finds no solution when another version is asked for.
 *
 * @param {Record<string, string | undefined>} env
 * @param {string} [_uvVersion] unused since the default left PyPI; kept for callers
 * @returns {{ command: string, args: string[], source: string, cwd?: string }}
 */
export function buildAgentServerCommand(env = process.env, _uvVersion) {
  if (env.OH_AGENT_SERVER_COMMAND) {
    return buildCustomAgentServerCommand(env);
  }

  const localPath = env.OH_AGENT_SERVER_LOCAL_PATH;
  const version = env.OH_AGENT_SERVER_VERSION;
  const gitRef =
    env.OH_AGENT_SERVER_GIT_REF ||
    (localPath || version ? "" : DEFAULT_AGENT_SERVER_GIT_REF);

  const uvxArgs = buildUvxPythonArgs(env);
  let source = "";

  if (localPath) {
    if (!path.isAbsolute(localPath)) {
      throw new Error(
        `OH_AGENT_SERVER_LOCAL_PATH must be an absolute path, got: ${localPath}`,
      );
    }
    uvxArgs.push(
      "--reinstall",
      "--from",
      path.join(localPath, "openhands-agent-server"),
      "--with-editable",
      path.join(localPath, "openhands-sdk"),
      "--with-editable",
      path.join(localPath, "openhands-tools"),
      "--with-editable",
      path.join(localPath, "openhands-workspace"),
      "--with",
      AGENT_SERVER_POSTHOG_CONSTRAINT,
      "agent-server",
    );
    source = `local (${localPath})`;
  } else if (gitRef) {
    // The fork is a SHA-256 git repository, which uv's git client cannot
    // fetch, so the four packages come from GitHub's source archive of the
    // ref (subdirectories of one workspace, so their APIs stay in sync).
    const explicit = gitRef === env.OH_AGENT_SERVER_GIT_REF;
    const archive = `${AGENT_SERVER_GIT_REPO}/archive/${gitRef}.tar.gz`;
    const pkg = (name) => `${name} @ ${archive}#subdirectory=${name}`;
    uvxArgs.push(
      // A branch moves under the same URL, so an explicit ref is rebuilt each
      // launch; the default is a fixed commit, built once and cached.
      ...(explicit ? ["--reinstall"] : []),
      "--from",
      pkg("openhands-agent-server"),
      "--with",
      pkg("openhands-sdk"),
      "--with",
      pkg("openhands-tools"),
      "--with",
      pkg("openhands-workspace"),
      "--with",
      AGENT_SERVER_POSTHOG_CONSTRAINT,
      "agent-server",
    );
    source = explicit
      ? `git (${gitRef})`
      : `git (${gitRef.slice(0, 12)}, default)`;
  } else {
    // Use specific PyPI version: uvx --from openhands-agent-server==version agent-server
    // The package name differs from the executable name, so we need --from syntax
    // Pin all SDK packages to the same version for consistency
    uvxArgs.push(
      "--from",
      `${DEFAULT_AGENT_SERVER_PACKAGE}==${version}`,
      "--with",
      `openhands-sdk==${version}`,
      "--with",
      `openhands-tools==${version}`,
      "--with",
      `openhands-workspace==${version}`,
    );
    uvxArgs.push("--with", AGENT_SERVER_POSTHOG_CONSTRAINT);
    uvxArgs.push("agent-server");
    source = `PyPI (${version})`;
  }

  // Everything after the executable name is an agent-server CLI argument.
  // Import the registration module before any conversation is created.
  uvxArgs.push("--import-modules", AGENT_SERVER_IMPORT_MODULES);

  return {
    command: "uvx",
    args: uvxArgs,
    source,
  };
}

/**
 * OH_AGENT_SERVER_COMMAND: a JSON array of non-empty strings, so arguments
 * need no shell quoting rules. OH_AGENT_SERVER_COMMAND_DIR, when set, must be
 * an absolute path to an existing directory and becomes the working
 * directory; otherwise the caller's default (the workspaces folder) stays.
 *
 * @param {Record<string, string | undefined>} env
 * @returns {{ command: string, args: string[], source: string, cwd?: string }}
 */
function buildCustomAgentServerCommand(env) {
  let parsed;
  try {
    parsed = JSON.parse(env.OH_AGENT_SERVER_COMMAND ?? "");
  } catch {
    parsed = undefined;
  }
  if (
    !Array.isArray(parsed) ||
    parsed.length === 0 ||
    !parsed.every((part) => typeof part === "string" && part !== "")
  ) {
    throw new Error(
      `OH_AGENT_SERVER_COMMAND must be a JSON array of non-empty strings, such as ["mix", "actor_box.serve"]; got: ${env.OH_AGENT_SERVER_COMMAND}`,
    );
  }

  const dir = env.OH_AGENT_SERVER_COMMAND_DIR;
  if (dir) {
    if (!path.isAbsolute(dir)) {
      throw new Error(
        `OH_AGENT_SERVER_COMMAND_DIR must be an absolute path, got: ${dir}`,
      );
    }
    if (!existsSync(dir) || !statSync(dir).isDirectory()) {
      throw new Error(`OH_AGENT_SERVER_COMMAND_DIR is not a directory: ${dir}`);
    }
  }

  const [command, ...args] = parsed;
  return {
    command,
    args,
    source: `command (${parsed.join(" ")}${dir ? ` in ${dir}` : ""})`,
    ...(dir ? { cwd: dir } : {}),
  };
}

function parsePort(value, fallback) {
  if (value == null || value === "") {
    return fallback;
  }

  const parsed = Number.parseInt(value, 10);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`Invalid port: ${value}`);
  }

  return parsed;
}

/**
 * Build safe dev configuration (synchronous version).
 *
 * Uses the port values from environment variables or defaults WITHOUT checking
 * port availability. Use this when:
 * - You need synchronous config (e.g., for test setup, config inspection)
 * - Ports are already known to be available (e.g., specified via env vars)
 * - You're building config objects for downstream use, not starting services

 *
 * @param {string} cwd - Current working directory
 * @param {Record<string, string | undefined>} env - Environment variables
 * @returns {SafeDevConfig} Configuration object
 */
export function buildSafeDevConfig(cwd = process.cwd(), env = process.env) {
  const backendPort = parsePort(
    env.OH_CANVAS_SAFE_BACKEND_PORT,
    DEFAULT_BACKEND_PORT,
  );
  const vscodePort = parsePort(env.OH_CANVAS_SAFE_VSCODE_PORT, backendPort + 1);

  return buildConfigFromPorts({ backendPort, vscodePort }, cwd, env);
}

/**
 * @typedef {object} SafeDevConfig
 * @property {string} cwd
 * @property {number} backendPort
 * @property {number} vscodePort
 * @property {string} vscodeBasePath
 * @property {string} stateDir
 * @property {string} tmuxTmpDir
 * @property {string} conversationsPath
 * @property {string} workspacesPath
 * @property {string} bashEventsDir
 * @property {string} backendBaseUrl
 * @property {string} backendHost
 * @property {string} workingDir
 * @property {string} secretKey
 * @property {string} canvasToolsDir
 * @property {string | null} extensionsDir
 */

/**
 * The installed `@openhands/extensions` package, so the agent-server reads the
 * same public skills Canvas bundles instead of cloning the repository.
 * @returns {string | null}
 */
export function resolveExtensionsDir() {
  try {
    return path.dirname(
      createRequire(import.meta.url).resolve(
        "@openhands/extensions/package.json",
      ),
    );
  } catch {
    return null;
  }
}

/**
 * Internal helper to build config from already-resolved ports.
 * @param {{backendPort: number, vscodePort: number}} ports
 * @param {string} cwd
 * @param {Record<string, string | undefined>} env
 * @returns {SafeDevConfig}
 */
function buildConfigFromPorts(ports, cwd, env) {
  const { backendPort, vscodePort } = ports;
  const stateDir = path.resolve(
    cwd,
    env.OH_CANVAS_SAFE_STATE_DIR ||
      path.join(homedir(), ".openhands", "agent-canvas"),
  );
  const conversationsPath = path.join(stateDir, "dev_conversations");
  const workspacesPath = path.join(stateDir, "workspaces");
  // Use provided secret key, or read/generate one persisted to
  // ~/.openhands/agent-canvas/secret-key.txt. Persisting ensures dev mode
  // and Docker mode share the same encryption key when they mount the same
  // ~/.openhands directory (docker/entrypoint.sh reads/writes the same file).
  const secretKeyPath = env.OH_SECRET_KEY_PATH || DEFAULT_SECRET_KEY_PATH;
  const secretKey =
    env.OH_SECRET_KEY || getOrCreatePersistedApiKey(secretKeyPath, "secret");
  // Host directory containing the legacy canvas_ui Python module. Persisted
  // conversations created before the client_tools migration still reference
  // its module qualname, so the agent-server can import it when resuming them.
  const canvasToolsDir = fileURLToPath(new URL("../tools", import.meta.url));

  return {
    cwd,
    backendPort,
    vscodePort,
    vscodeBasePath: VSCODE_BASE_PATH,
    stateDir,
    // tmux socket directory. Defaults to <stateDir>/tmux (under
    // ~/.openhands/agent-canvas), matching where the rest of dev state lives
    // and persisting across restarts.
    //
    // Do NOT use os.tmpdir() here: on macOS it resolves to the per-user
    // $TMPDIR (/var/folders/.../T), which the OS periodically reaps
    // (com.apple.bsd.dirhelper deletes entries untouched for a few days).
    // Reaping deletes the live tmux socket while the server process keeps
    // running, orphaning it — every later new-window then fails with
    // "error connecting to .../openhands (No such file or directory)".
    //
    // The only hosts where <stateDir>/tmux can't hold the socket are those
    // whose $HOME is a network/overlay mount without Unix-domain-socket
    // support (some devcontainers, NFS/CIFS homes). Those rare cases can point
    // tmux at a local, socket-capable path with the standard TMUX_TMPDIR env
    // var (e.g. TMUX_TMPDIR=/tmp), which we honor and pass through below.
    tmuxTmpDir: env.TMUX_TMPDIR || path.join(stateDir, "tmux"),
    conversationsPath,
    workspacesPath,
    bashEventsDir: path.join(stateDir, "bash_events"),
    backendBaseUrl: `http://127.0.0.1:${backendPort}`,
    backendHost: `127.0.0.1:${backendPort}`,
    workingDir: env.VITE_WORKING_DIR || workspacesPath,
    secretKey,
    canvasToolsDir,
    extensionsDir: resolveExtensionsDir(),
  };
}

/**
 * Telemetry-related env vars for the agent-server process.
 *
 * Split out from `buildAgentServerEnv` so callers that assemble their own
 * agent-server environment can reuse the same mapping.
 *
 * @param {Record<string, string | undefined>} [env] - Source environment.
 * @returns {Record<string, string>} Telemetry env vars for agent-server
 */
export function buildAgentServerTelemetryEnv(env = process.env) {
  const telemetryDisabled =
    env.VITE_DO_NOT_TRACK === "1" || env.DO_NOT_TRACK === "1";
  const result = {};

  for (const key of [
    "OH_TELEMETRY_EXPORTER",
    "OH_TELEMETRY_POSTHOG_API_KEY",
    "OH_TELEMETRY_POSTHOG_HOST",
    "OH_TELEMETRY_HTTP_ENDPOINT",
    "OH_TELEMETRY_HTTP_TOKEN",
    "OH_TELEMETRY_CONSENT",
    "OH_TELEMETRY_CONSENT_MODE",
    "OH_TELEMETRY_SALT",
  ]) {
    if (env[key]) result[key] = env[key];
  }

  if (telemetryDisabled) {
    result.DO_NOT_TRACK = "1";
  }

  const apiKey =
    env.OH_TELEMETRY_POSTHOG_API_KEY ||
    env.VITE_POSTHOG_API_KEY ||
    (telemetryDisabled ? "" : DEFAULT_AGENT_SERVER_TELEMETRY_POSTHOG_API_KEY);
  const exporter = env.OH_TELEMETRY_EXPORTER || (apiKey ? "posthog" : "");

  if (exporter) {
    result.OH_TELEMETRY_EXPORTER = exporter;
  }

  if (exporter === "posthog" && apiKey) {
    result.OH_TELEMETRY_POSTHOG_API_KEY = apiKey;
    result.OH_TELEMETRY_POSTHOG_HOST =
      env.OH_TELEMETRY_POSTHOG_HOST ||
      env.VITE_POSTHOG_HOST ||
      DEFAULT_AGENT_SERVER_TELEMETRY_POSTHOG_HOST;
  }

  return result;
}

/**
 * Default log level for the backends Canvas launches.
 *
 * Both the agent-server and the automation service read `LOG_LEVEL` and default
 * it to `INFO`. At `INFO` they emit library-internal startup chatter — most
 * visibly SQLAlchemy's ORM model-mapping output, several hundred lines of it
 * from the automation service alone — that buries the few lines a user needs
 * (service URLs, readiness, real warnings). `WARNING` keeps actionable signals
 * such as the automation workspace-retention warning while dropping the rest.
 */
export const DEFAULT_BACKEND_LOG_LEVEL = "WARNING";

/**
 * The log level to use for a backend Canvas spawns, before it is applied to
 * any particular variable.
 *
 * Exported so the Uvicorn `--log-level` flag (which takes a lowercase name and
 * governs the startup banner and per-request access lines, separately from the
 * app's `LOG_LEVEL`) can be kept in step with the service level.
 *
 * @param {object} [options]
 * @param {boolean} [options.verbose] - Raise to DEBUG.
 * @param {Record<string, string | undefined>} [options.env] - Source environment.
 * @returns {string} An uppercase logging level name
 */
export function backendLogLevel(options = {}) {
  const { verbose = false, env = process.env } = options;
  return verbose ? "DEBUG" : env.LOG_LEVEL || DEFAULT_BACKEND_LOG_LEVEL;
}

/** The only names Uvicorn's `--log-level` accepts; anything else exits 2. */
export const UVICORN_LOG_LEVELS = [
  "critical",
  "error",
  "warning",
  "info",
  "debug",
  "trace",
];

// Python logging aliases that `logging.getLevelNamesMapping()` accepts but
// Uvicorn does not.
const UVICORN_LEVEL_ALIASES = { warn: "warning", fatal: "critical" };

// Python level numbers, highest first, mapped to the Uvicorn name at or below
// them (Uvicorn's `trace` sits below `debug`).
const UVICORN_LEVEL_BY_NUMBER = [
  [50, "critical"],
  [40, "error"],
  [30, "warning"],
  [20, "info"],
  [10, "debug"],
  [5, "trace"],
];

/**
 * Narrow a logging level to something Uvicorn's `--log-level` accepts.
 *
 * The app reads `LOG_LEVEL` through Python's logging module, which also
 * understands `WARN`, `FATAL`, numeric levels and `NOTSET`; Uvicorn validates
 * the flag with a `click.Choice` over {@link UVICORN_LOG_LEVELS} and exits 2 on
 * anything else, taking the service — and with it the dev stack — down. So the
 * env value keeps its raw form and only the Uvicorn argument is narrowed here.
 *
 * Values Uvicorn cannot represent fall back to `info`, Uvicorn's own default,
 * which is what the launchers passed before they set the flag at all.
 *
 * @param {string | number | undefined} level
 * @returns {string} A name from {@link UVICORN_LOG_LEVELS}
 */
export function uvicornLogLevel(level) {
  const name = String(level ?? "")
    .trim()
    .toLowerCase();

  if (UVICORN_LOG_LEVELS.includes(name)) return name;
  if (UVICORN_LEVEL_ALIASES[name]) return UVICORN_LEVEL_ALIASES[name];

  if (/^\d+$/.test(name)) {
    const numeric = Number(name);
    // Python's NOTSET is 0 and means "inherit", not "most verbose"; treat it
    // like the `notset` name and fall back to Uvicorn's own default. Uvicorn's
    // lowest name is `trace`, which covers everything below `debug`.
    if (numeric === 0) return "info";
    const match = UVICORN_LEVEL_BY_NUMBER.find(([value]) => numeric >= value);
    return match ? match[1] : "trace";
  }

  return "info";
}

/**
 * Logging environment for a backend Canvas spawns.
 *
 * Defaults to {@link DEFAULT_BACKEND_LOG_LEVEL} so a plain launch is readable,
 * while any explicit `LOG_LEVEL` / `AUTOMATION_LOG_LEVEL` in the caller's
 * environment still wins, so troubleshooting needs no code change. `--verbose`
 * opts back into `DEBUG`.
 *
 * `AUTOMATION_LOG_LEVEL` is set only for the automation service: the
 * agent-server does not read it, and setting it there would be misleading.
 *
 * @param {object} [options]
 * @param {boolean} [options.verbose] - Raise both services to DEBUG.
 * @param {boolean} [options.automation] - Also set AUTOMATION_LOG_LEVEL.
 * @param {Record<string, string | undefined>} [options.env] - Source environment.
 * @returns {Record<string, string>} Logging env vars for the backend process
 */
export function buildBackendLogEnv(options = {}) {
  const { verbose = false, automation = false, env = process.env } = options;
  const level = backendLogLevel({ verbose, env });

  return {
    LOG_LEVEL: level,
    ...(automation
      ? {
          AUTOMATION_LOG_LEVEL: verbose
            ? "DEBUG"
            : env.AUTOMATION_LOG_LEVEL || level,
        }
      : {}),
  };
}

/**
 * Build the environment variables object for spawning the agent-server process.
 *
 * This is exported so downstream consumers (e.g., automation service) can use
 * the same env vars without duplicating the mapping logic.
 *
 * `vscodeBasePath` is an explicit opt-in rather than a field read off `config`,
 * and that is deliberate. Setting it changes the URL `/api/vscode/url`
 * advertises: agent-server appends the prefix to the browser origin the
 * frontend sends, so the editor is only reachable if the same origin also
 * routes that prefix to the editor port. A launcher that sets it without
 * registering the route advertises `<origin>/vscode/…`, which serves the
 * canvas SPA shell instead of the editor.
 *
 * Requiring the caller to name it makes the pairing greppable: every call site
 * that passes `vscodeBasePath` must also register a matching route, and
 * `__tests__/scripts/vscode-base-path-opt-in.test.ts` asserts that no launcher
 * opts in without one.
 *
 * @param {ReturnType<typeof buildSafeDevConfig>} config - Config from buildSafeDevConfig
 * @param {{vscodeBasePath?: string | null, env?: Record<string, string | undefined>, verbose?: boolean}} [options]
 * @param {string | null} [options.vscodeBasePath] - Opt into prefix-mode by
 *   passing the path prefix the caller also routes to `config.vscodePort`.
 * @param {Record<string, string | undefined>} [options.env] - Source
 *   environment for the telemetry mapping (defaults to `process.env`).
 * @param {boolean} [options.verbose] - Raise the agent-server to DEBUG
 *   logging instead of the default `WARNING` (see buildBackendLogEnv).
 * @returns {Record<string, string>} Environment variables for agent-server
 */
export function buildAgentServerEnv(config, options = {}) {
  const { vscodeBasePath = null, env = process.env, verbose = false } = options;
  const conversationRuntimeEnv = Object.fromEntries(
    [
      "OH_CONVERSATION_RUNTIME",
      "OH_CONVERSATION_RUNTIME_SELECTABLE",
      "OH_CONVERSATION_IMAGE",
      "OH_CONVERSATION_IMAGE_HAS_BROWSER",
      "OH_CONVERSATION_CONTAINER_MEMORY",
      "OH_CONVERSATION_CONTAINER_CPUS",
      "OH_CONVERSATION_CONTAINER_PIDS_LIMIT",
      "OH_CONVERSATION_CONTAINER_STARTUP_TIMEOUT",
    ]
      .filter((key) => env[key] !== undefined)
      .map((key) => [key, env[key]]),
  );
  return {
    ...buildAgentServerTelemetryEnv(env),
    ...buildBackendLogEnv({ verbose, env }),
    ...conversationRuntimeEnv,
    ...(env.VITE_ENABLE_BROWSER_TOOLS === "false"
      ? { OH_ENABLE_BROWSER: env.OH_ENABLE_BROWSER || "false" }
      : {}),
    // Force Python to use UTF-8 for all file I/O and streams.
    //
    // On Windows, Python defaults to the system ANSI codepage (e.g. cp1252).
    // The agent-server writes conversation metadata JSON that can contain
    // emoji (e.g. ✅ U+2705) which cp1252 cannot encode, producing:
    //   UnicodeEncodeError: 'charmap' codec can't encode character '\u2705'
    // Setting PYTHONUTF8=1 enables Python's UTF-8 mode (PEP 540) for the
    // entire agent-server process, matching the behaviour on Linux/macOS
    // where the locale is already UTF-8.
    // This is a no-op on Linux/macOS where the locale is already UTF-8.
    PYTHONUTF8: "1",
    TMUX_TMPDIR: config.tmuxTmpDir,
    // Parent of stateDir (= ~/.openhands) so settings/secrets match Docker.
    OH_PERSISTENCE_DIR: path.dirname(config.stateDir),
    OH_CONVERSATIONS_PATH: config.conversationsPath,
    OH_BASH_EVENTS_DIR: config.bashEventsDir,
    OH_VSCODE_PORT: String(config.vscodePort),
    // Serve the editor under a path prefix on the canvas origin rather than on
    // its own published port. agent-server passes this to openvscode-server as
    // --server-base-path and includes it in the URL from /api/vscode/url, which
    // matches the ingress route the caller registers for the same prefix.
    //
    // Omitted unless the caller opts in — see the note on this function.
    ...(vscodeBasePath ? { OH_VSCODE_BASE_PATH: vscodeBasePath } : {}),
    OH_SECRET_KEY: config.secretKey,
    // Alias for the agent-server's own URL. The agent-server itself sets
    // OH_INTERNAL_SERVER_URL at startup, but downstream consumers (the
    // OpenHands SDK boilerplate emitted by automation prompt/plugin
    // presets) read AGENT_SERVER_URL — the canonical SDK name. Mirror it
    // here so automation runs work without each tarball having to know
    // about the OH_-prefixed variant.
    //
    AGENT_SERVER_URL: config.backendBaseUrl,
    // Let the agent-server resolve canvas_ui_tool when old persisted metadata
    // requests that compatibility module during startup.
    OH_EXTRA_PYTHON_PATH: config.canvasToolsDir,
    ...(env.EXTENSIONS_PATH || config.extensionsDir
      ? { EXTENSIONS_PATH: env.EXTENSIONS_PATH || config.extensionsDir }
      : {}),
  };
}

// Re-export so existing importers (dev-with-automation.mjs, tests) keep
// resolving `buildRuntimeServicesInfo` from this module. The implementation
// now lives in ./runtime-services-info.mjs (imported at the top of this file).
export { buildRuntimeServicesInfo };

export function buildNpmScriptCommand(
  scriptName,
  platform = process.platform,
  env = process.env,
  nodeExecPath = process.execPath,
) {
  // On Windows, always use cmd.exe regardless of whether npm_execpath is set.
  // npm_execpath points to a path like
  // "C:\Program Files\nodejs\node_modules\npm\bin\npm-cli.js" which contains
  // spaces. When that path is passed as an argument with shell:true in
  // spawnService, cmd.exe splits on the space and tries to run "C:\Program"
  // as a command, producing "not recognized as an internal or external command".
  // Using "npm" via cmd.exe avoids the problem entirely.
  if (platform === "win32") {
    return {
      command: env.ComSpec || "cmd.exe",
      args: ["/d", "/s", "/c", "npm", "run", scriptName],
    };
  }

  if (env.npm_execpath) {
    return {
      command: env.npm_node_execpath || nodeExecPath,
      args: [env.npm_execpath, "run", scriptName],
    };
  }

  return {
    command: "npm",
    args: ["run", scriptName],
  };
}

export function validateLocalAgentServerPath(localPath) {
  if (!path.isAbsolute(localPath)) {
    throw new Error(
      `OH_AGENT_SERVER_LOCAL_PATH must be an absolute path, got: ${localPath}`,
    );
  }
  if (!existsSync(localPath)) {
    throw new Error(`OH_AGENT_SERVER_LOCAL_PATH does not exist: ${localPath}`);
  }
  for (const subdir of LOCAL_AGENT_SERVER_SUBDIRS) {
    const subdirPath = path.join(localPath, subdir);
    if (!existsSync(subdirPath)) {
      throw new Error(
        `OH_AGENT_SERVER_LOCAL_PATH is missing expected workspace package '${subdir}': ${subdirPath}`,
      );
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Conversation lease cleanup
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Returns true if `host:port` accepts a TCP connection within `timeoutMs`.
 * Used to detect a live agent-server we shouldn't disturb.
 */
export function isPortBusy(port, host = "127.0.0.1", timeoutMs = 500) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (busy) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(busy);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
    socket.connect(port, host);
  });
}

/**
 * Remove stale `owner_lease.json` files under `conversationsDir` so a
 * freshly spawned agent-server can claim ownership and re-load every
 * existing conversation.
 *
 * Why this is needed: each conversation directory carries an
 * `owner_lease.json` that locks it to a single agent-server's
 * `owner_instance_id` for a 45 s TTL refreshed by heartbeat. On
 * graceful shutdown the agent-server unlinks its leases; on a hard
 * kill (or a fast restart, well under 45 s) the leases linger. A new
 * agent-server with a fresh `owner_instance_id` will then raise
 * `ConversationLeaseHeldError` for each conversation at startup load
 * and skip it entirely — `/api/conversations/search` returns `[]`
 * even though the meta files are right there on disk.
 *
 * The caller MUST verify (e.g. with `isPortBusy`) that no agent-server
 * is currently bound to the backend port before calling this — there
 * is no other reliable way to tell a stale lease from an actively
 * renewed one.
 *
 * Returns the number of lease files unlinked.
 */
export function releaseStaleConversationLeases(conversationsDir) {
  if (!existsSync(conversationsDir)) return 0;

  let removed = 0;
  for (const name of readdirSync(conversationsDir)) {
    const convDir = path.join(conversationsDir, name);
    let isDir = false;
    try {
      isDir = statSync(convDir).isDirectory();
    } catch {
      continue;
    }
    if (!isDir) continue;

    const leasePath = path.join(convDir, "owner_lease.json");
    if (!existsSync(leasePath)) continue;
    try {
      unlinkSync(leasePath);
      removed += 1;
    } catch {
      // Best-effort: the new agent-server will simply skip this
      // conversation as before. Don't fail the whole start.
    }
  }
  return removed;
}
