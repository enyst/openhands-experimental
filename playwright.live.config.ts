import { defineConfig, devices } from "@playwright/test";
import { resolve } from "node:path";

const liveE2EFrontendPort = process.env.LIVE_E2E_FRONTEND_PORT ?? "3101";
// It goes into a URL and a shell command.
const portNumber = Number(liveE2EFrontendPort);
if (
  !/^\d+$/.test(liveE2EFrontendPort) ||
  portNumber < 1 ||
  portNumber > 65535
) {
  throw new Error("LIVE_E2E_FRONTEND_PORT must be a port number (1-65535).");
}
// Away from a normal dev stack (8000 / 18000), so a run never reuses one.
const liveE2EBackendPort = "18100";
// The launcher keeps its members database here; the suite makes its agent
// key in it (tests/e2e/live/utils).
const liveE2EStateDir = resolve(".tmp/live-e2e-state");
process.env.LIVE_E2E_STATE_DIR = liveE2EStateDir;
// The front's own origin on loopback, which its Origin check expects.
const liveE2EFrontendURL = `http://127.0.0.1:${liveE2EFrontendPort}/`;
process.env.LIVE_E2E_FRONTEND_URL = liveE2EFrontendURL.slice(0, -1);
const liveE2EVideoMode =
  process.env.LIVE_E2E_RECORD_VIDEO === "on" ? "on" : "retain-on-failure";
// tmux binds <TMUX_TMPDIR>/tmux-<uid>/openhands-<32 hex>. Under this
// checkout's .tmp state dir that exceeds the 104/108-byte Unix socket path
// limit on CI runners, and every conversation then fails to start its terminal.
const liveE2ETmuxTmpDir = `/tmp/oh-live-e2e-tmux-${process.getuid?.() ?? 0}`;

function shellQuote(value: string) {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

function envAssignment(name: string, value: string) {
  return `${name}=${shellQuote(value)}`;
}

export default defineConfig({
  testDir: "./tests/e2e/live",
  testMatch: /.*\.spec\.ts/,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  timeout: 180_000,
  reporter: [
    ["line"],
    ["json", { outputFile: "test-results-live/results.json" }],
    ["html", { outputFolder: "playwright-report-live", open: "never" }],
  ],
  outputDir: "test-results-live",
  use: {
    baseURL: liveE2EFrontendURL,
    screenshot: "only-on-failure",
    trace: "off",
    video: liveE2EVideoMode,
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  // This live stack is intended for macOS/Linux shells and Ubuntu CI runners;
  // the command below intentionally uses POSIX environment assignment syntax.
  webServer: {
    command:
      "node -e \"const fs=require('node:fs'); for (const p of ['.tmp/live-e2e-state','node_modules/.vite']) fs.rmSync(p,{recursive:true,force:true});\" && " +
      [
        envAssignment("OH_CANVAS_SAFE_STATE_DIR", liveE2EStateDir),
        // On loopback, at the test origin, whatever the shell exports.
        "OH_BIND_HOST=127.0.0.1",
        envAssignment("OH_CANVAS_PUBLIC_URL", liveE2EFrontendURL.slice(0, -1)),
        envAssignment("TMUX_TMPDIR", liveE2ETmuxTmpDir),
        envAssignment("OH_CANVAS_SAFE_BACKEND_PORT", liveE2EBackendPort),
        "VITE_DO_NOT_TRACK=1",
        "VITE_ENABLE_BROWSER_TOOLS=false",
        `npm run dev -- --port ${liveE2EFrontendPort}`,
      ].join(" "),
    url: liveE2EFrontendURL,
    timeout: 120_000,
    reuseExistingServer: false,
    // Playwright's default teardown SIGKILLs the shell's process group, but
    // the launcher spawns the Agent Server detached, so it survives holding
    // the webServer's stdout and Playwright waits on it until the CI job
    // times out. SIGTERM lets the launcher stop its services first.
    gracefulShutdown: { signal: "SIGTERM", timeout: 15_000 },
  },
});
