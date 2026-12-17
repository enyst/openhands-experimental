# Windows quickstart (PowerShell)

This doc contains **Windows-specific** command syntax for running Agent Canvas on Windows, with or without a **Docker sandbox**.

For the main install options and overall context, see [README.md](./README.md).

## Option 1: Without a Docker Sandbox (Windows, PowerShell)

This runs the server directly on your host with your account’s file access. For a source checkout of this fork, use Node.js 24 and uv. Run these commands from the repository root in PowerShell.

```powershell
node --version
uv --version
npm ci
npm run dev
```

Open the one-time local sign-in link printed at startup. Restart Canvas if you need another link. The first run may take several minutes while uv downloads the pinned Agent Server and its dependencies.

## Option 2: With a Docker Sandbox (Windows)

The all-in-one Docker image is not supported in this fork. It depended on a shared session key, which was removed: people sign in and agents use keys.

## Option 3: With Multiple Docker Sandboxes (WSL 2)

For per-conversation containers, run Canvas inside a Linux distribution under WSL 2, with Docker Desktop's WSL integration enabled for that distribution. Install Node.js 24 or later and `uv` inside WSL, and confirm that `docker info` succeeds there.

Run the [multiple-sandbox quickstart](./README.md#option-3-with-multiple-docker-sandboxes) in the WSL shell, using workspace paths inside that Linux environment. The native Windows host is not supported by this runtime, which uses POSIX user/group IDs.
