// Find a run's services among the launcher's descendants, for `service`
// status/stop/pause/resume. The launcher starts each service in its own
// process group, so a service is found by walking the process tree under the
// launcher, and is then signalled by its group.
//
// automation and frontend are known by their command lines. The agent-server
// may be another implementation (launch --server-command, such as actor-box,
// whose process is the BEAM VM), so it is known by what the launcher gave it,
// not by a Python command line: the launcher appends `--host H --port P` to
// whatever command it runs, and the server then listens on P.

import { readFileSync, readdirSync, readlinkSync } from "node:fs";
import { spawnSync } from "node:child_process";

export const SERVICE_PATTERNS = {
  automation:
    /openhands-automation|automation[./](app|main|server)|uvicorn\S* .*automation/,
  "agent-server":
    /openhands-agent-server|openhands[./]agent_server|bin\/agent-server /,
  frontend: /static-server\.mjs/,
};

/** Rows of `ps -eo pid=,ppid=,pgid=,args=`. */
export function parseProcessRows(listing) {
  return listing
    .split("\n")
    .map((line) => line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/))
    .filter(Boolean)
    .map((m) => ({ pid: +m[1], ppid: +m[2], pgid: +m[3], args: m[4] }));
}

/** Every row below rootPid in the parent tree, rootPid itself excluded. */
export function descendantsOf(rows, rootPid) {
  const found = [];
  const frontier = [rootPid];
  const seen = new Set([rootPid]);
  while (frontier.length) {
    const parent = frontier.pop();
    for (const row of rows) {
      if (row.ppid === parent && !seen.has(row.pid)) {
        seen.add(row.pid);
        found.push(row);
        frontier.push(row.pid);
      }
    }
  }
  return found;
}

/** True when a command line carries `--port P` or `--port=P` as its own words. */
export function hasPortArg(args, port) {
  if (!Number.isSafeInteger(port) || port <= 0) return false;
  const words = args.split(/\s+/);
  const want = String(port);
  return words.some(
    (word, i) =>
      word === `--port=${want}` || (word === "--port" && words[i + 1] === want),
  );
}

/**
 * Socket inodes listening on TCP port `port`, from /proc/net/tcp and tcp6.
 * A missing table (no IPv6) contributes nothing.
 */
export function listeningInodes(
  port,
  { readFile = (path) => readFileSync(path, "utf8") } = {},
) {
  const inodes = new Set();
  const hexPort = port.toString(16).toUpperCase().padStart(4, "0");
  for (const table of ["/proc/net/tcp", "/proc/net/tcp6"]) {
    let text;
    try {
      text = readFile(table);
    } catch {
      continue;
    }
    for (const line of text.split("\n").slice(1)) {
      const fields = line.trim().split(/\s+/);
      // sl local_address rem_address st ... inode (field 9)
      if (fields.length < 10) continue;
      const local = fields[1].split(":").pop()?.toUpperCase();
      if (local === hexPort && fields[3] === "0A" && fields[9] !== "0")
        inodes.add(fields[9]);
    }
  }
  return inodes;
}

/**
 * The pids among `pids` that hold a socket listening on `port`. Linux reads
 * /proc; elsewhere `lsof` answers when present. Unreadable processes and a
 * missing lsof yield no owners, never an error: command lines still match.
 */
export function portListeners(
  port,
  pids,
  {
    platform = process.platform,
    readFile = (path) => readFileSync(path, "utf8"),
    readDirectory = readdirSync,
    readLink = readlinkSync,
    run = (cmd, args) => spawnSync(cmd, args, { encoding: "utf8" }),
  } = {},
) {
  const owners = new Set();
  if (!Number.isSafeInteger(port) || port <= 0 || !pids.length) return owners;
  if (platform !== "linux") {
    const res = run("lsof", ["-nP", "-t", `-iTCP:${port}`, "-sTCP:LISTEN"]);
    if (res?.status !== 0 || typeof res.stdout !== "string") return owners;
    const listed = new Set(res.stdout.split(/\s+/).filter(Boolean).map(Number));
    for (const pid of pids) if (listed.has(pid)) owners.add(pid);
    return owners;
  }
  const inodes = listeningInodes(port, { readFile });
  if (!inodes.size) return owners;
  for (const pid of pids) {
    let fds;
    try {
      fds = readDirectory(`/proc/${pid}/fd`);
    } catch {
      continue;
    }
    for (const fd of fds) {
      let target;
      try {
        target = readLink(`/proc/${pid}/fd/${fd}`);
      } catch {
        continue;
      }
      const m = /^socket:\[(\d+)\]$/.exec(target);
      if (m && inodes.has(m[1])) {
        owners.add(pid);
        break;
      }
    }
  }
  return owners;
}

/**
 * The launcher descendants that are `service`. For the agent-server this is
 * the Python command line, any process the launcher gave `--port P` (P the
 * run's agentServer port), or any process listening on P, so another
 * implementation is found by what it was started as, not by its language.
 *
 * @param {{pid:number, ppid:number, pgid:number, args:string}[]} procs
 * @param {string} service
 * @param {{ agentServerPort?: number, listeners?: Set<number> }} [options]
 */
export function serviceProcesses(
  procs,
  service,
  { agentServerPort, listeners = new Set() } = {},
) {
  const pattern = SERVICE_PATTERNS[service];
  if (!pattern) return [];
  return procs.filter(
    (p) =>
      pattern.test(p.args) ||
      (service === "agent-server" &&
        (hasPortArg(p.args, agentServerPort) || listeners.has(p.pid))),
  );
}
