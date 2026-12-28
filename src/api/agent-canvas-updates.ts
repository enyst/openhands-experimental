export const CANVAS_REPO = "openhands-experimental";
export const SERVER_REPO = "openhands-agent-server";
export type Repository = typeof CANVAS_REPO | typeof SERVER_REPO;

export interface Revision {
  sha: string;
  title?: string;
}
export interface RevisionCheck {
  running?: Revision;
  main?: Revision;
  status: "current" | "newer" | "unknown";
}

// Both Experimental repositories use SHA-256. A prefix, dirty suffix or
// package version must never become part of a public request.
export function exactRevision(value: unknown): string | undefined {
  return typeof value === "string" && /^[0-9a-f]{64}$/.test(value)
    ? value
    : undefined;
}

interface Commit {
  sha?: unknown;
  commit?: { message?: unknown };
}

function revision(data: Commit): Revision {
  const sha = exactRevision(data.sha);
  const message = data.commit?.message;
  if (!sha || typeof message !== "string" || !message.trim())
    throw new Error("Invalid commit");
  const [subject, ...body] = message.trim().split(/\r?\n/);
  const pr = /^Merge pull request (#\d+) from /.exec(subject);
  const title = body.find((line) => line.trim())?.trim();
  return {
    sha,
    title: (pr && title ? `${title} (${pr[1]})` : subject).slice(0, 200),
  };
}

export async function checkRevision(
  repo: Repository,
  value: unknown,
): Promise<RevisionCheck> {
  const sha = exactRevision(value);
  if (!sha) return { status: "unknown" };
  const result: RevisionCheck = { status: "unknown", running: { sha } };
  try {
    const signal = AbortSignal.timeout(8000);
    const read = async (path: string) => {
      const response = await fetch(
        `https://api.github.com/repos/enyst/${repo}/${path}`,
        {
          signal,
          credentials: "omit",
          referrerPolicy: "no-referrer",
          redirect: "error",
          cache: "no-store",
        },
      );
      if (!response.ok) throw new Error("Revision unavailable");
      return response.json();
    };
    const main = revision(await read("commits/main"));
    if (sha === main.sha) return { status: "current", running: main, main };
    // Freeze the head across calls. Only a strict descendant can be newer.
    const comparison = await read(`compare/${sha}...${main.sha}?per_page=1`);
    const running = revision(comparison.base_commit);
    if (running.sha !== sha) return result;
    result.running = running;
    result.main = main;
    if (
      comparison.status === "ahead" &&
      Number.isSafeInteger(comparison.ahead_by) &&
      comparison.ahead_by > 0 &&
      comparison.behind_by === 0 &&
      comparison.merge_base_commit?.sha === sha
    )
      result.status = "newer";
  } catch {
    // Offline, rate-limited, or malformed. Never retain a previous update.
  }
  return result;
}
