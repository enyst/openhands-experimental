// @vitest-environment node
import { spawn } from "node:child_process";
import { once } from "node:events";
import net from "node:net";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

describe("agent-canvas CLI", () => {
  it("shows usage info in --help output", async () => {
    const child = spawn(process.execPath, ["bin/agent-canvas.mjs", "--help"], {
      cwd: repoRoot,
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });

    const [code] = await once(child, "exit");

    expect(code).toBe(0);
    expect(stderr).toBe("");
    expect(stdout).toContain("@openhands/agent-canvas");
    expect(stdout).toContain("USAGE:");
    // The front needs the pages and the agent server together.
    expect(stdout).not.toContain("--frontend-only");
    expect(stdout).not.toContain("--backend-only");
    expect(stdout).toContain("SIGN-IN:");
    expect(stdout).not.toContain("--allow-lan-session-key");
    expect(stdout).toContain("--help");
  });

  it("reports a busy ingress port once without a stack trace", async () => {
    const occupied = net.createServer();
    await new Promise<void>((resolve) =>
      occupied.listen(0, "127.0.0.1", resolve),
    );
    const port = (occupied.address() as net.AddressInfo).port;
    const state = mkdtempSync(resolve(tmpdir(), "canvas-busy-port-"));
    // A copy of the CLI beside an empty build/, so no frontend build is needed.
    const root = mkdtempSync(resolve(tmpdir(), "canvas-busy-port-root-"));
    try {
      mkdirSync(resolve(root, "bin"));
      mkdirSync(resolve(root, "build"));
      copyFileSync(
        resolve(repoRoot, "bin", "agent-canvas.mjs"),
        resolve(root, "bin", "agent-canvas.mjs"),
      );
      for (const dir of ["scripts", "config"])
        symlinkSync(
          resolve(repoRoot, dir),
          resolve(root, dir),
          process.platform === "win32" ? "junction" : "dir",
        );
      // The occupied port prevents any service from starting. Stub only uvx
      // discovery so this CLI diagnostic test also runs without Python tools.
      if (process.platform === "win32") {
        writeFileSync(resolve(state, "uvx.cmd"), "@exit /b 0\r\n");
      } else {
        writeFileSync(resolve(state, "uvx"), "#!/bin/sh\nexit 0\n", {
          mode: 0o700,
        });
      }
      const child = spawn(
        process.execPath,
        [resolve(root, "bin", "agent-canvas.mjs"), "--port", String(port)],
        {
          cwd: repoRoot,
          env: {
            ...process.env,
            PATH: `${state}${delimiter}${process.env.PATH ?? ""}`,
            HOME: state,
            USERPROFILE: state,
            OH_CANVAS_SAFE_STATE_DIR: state,
            OH_AGENT_SERVER_LOCAL_PATH: "",
            OH_AUTOMATION_LOCAL_PATH: "",
          },
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      let output = "";
      child.stdout.on("data", (chunk) => {
        output += chunk.toString();
      });
      child.stderr.on("data", (chunk) => {
        output += chunk.toString();
      });
      const [code] = await once(child, "exit");
      expect(code).toBe(1);
      expect(
        output.match(/Cannot start: the following ports are already in use/g),
        output,
      ).toHaveLength(1);
      expect(output).not.toMatch(/\n\s+at /);
      expect(output).toContain("--port <other>");
      expect(output).toContain("PORT=<other>");
    } finally {
      await new Promise<void>((resolve) => occupied.close(() => resolve()));
      rmSync(state, { recursive: true, force: true });
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("refuses --backend-only: the front needs the pages too", async () => {
    // --backend-only skips the CLI's own build/ check, so this needs no build.
    const child = spawn(
      process.execPath,
      ["bin/agent-canvas.mjs", "--backend-only"],
      { cwd: repoRoot, stdio: ["ignore", "pipe", "pipe"] },
    );
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      output += chunk.toString();
    });
    const [code] = await once(child, "exit");

    expect(code).toBe(1);
    expect(output).toContain(
      "--backend-only is not available: the front needs the pages and the agent server together.",
    );
  });
});
