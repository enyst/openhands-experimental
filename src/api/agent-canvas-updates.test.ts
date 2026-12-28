import { afterEach, expect, it, vi } from "vitest";
import { checkRevision, CANVAS_REPO } from "./agent-canvas-updates";

const running = "a".repeat(64);
const main = "b".repeat(64);
const commit = (sha: string) => ({
  sha,
  commit: {
    message:
      "Merge pull request #42 from enyst/topic\n\nBetter previews\n\nDetails",
  },
});
const request = vi.fn();
afterEach(() => {
  vi.unstubAllGlobals();
  request.mockReset();
});

it.each([
  "",
  "unknown",
  "abc1234",
  running + "-dirty",
  "../other",
  "a".repeat(40),
])("rejects unverified revision %s without sending it", async (value) => {
  vi.stubGlobal("fetch", request);
  expect(await checkRevision(CANVAS_REPO, value)).toEqual({
    status: "unknown",
  });
  expect(request).not.toHaveBeenCalled();
});

it("recognizes the running main and extracts the PR title", async () => {
  vi.stubGlobal(
    "fetch",
    request.mockResolvedValue(Response.json(commit(running))),
  );
  expect(await checkRevision(CANVAS_REPO, running)).toMatchObject({
    status: "current",
    running: { sha: running, title: "Better previews (#42)" },
  });
  expect(request).toHaveBeenCalledTimes(1);
});

it.each(["ahead", "behind", "diverged", "identical"])(
  "compares immutable commits for %s",
  async (status) => {
    vi.stubGlobal(
      "fetch",
      request
        .mockResolvedValueOnce(Response.json(commit(main)))
        .mockResolvedValueOnce(
          Response.json({
            status,
            ahead_by: 1,
            behind_by: 0,
            base_commit: commit(running),
            merge_base_commit: commit(running),
          }),
        ),
    );
    expect(await checkRevision(CANVAS_REPO, running)).toMatchObject({
      status: status === "ahead" ? "newer" : "unknown",
      running: { sha: running },
      main: { sha: main },
    });
    expect(request).toHaveBeenLastCalledWith(
      "https://api.github.com/repos/enyst/openhands-experimental/compare/" +
        running +
        "..." +
        main +
        "?per_page=1",
      expect.objectContaining({
        credentials: "omit",
        redirect: "error",
        referrerPolicy: "no-referrer",
      }),
    );
  },
);

it("keeps the running hash on GitHub failures", async () => {
  vi.stubGlobal(
    "fetch",
    request.mockResolvedValue(new Response(null, { status: 403 })),
  );
  expect(await checkRevision(CANVAS_REPO, running)).toEqual({
    status: "unknown",
    running: { sha: running },
  });
});

it("does not accept an ahead response without proof of ancestry", async () => {
  vi.stubGlobal(
    "fetch",
    request
      .mockResolvedValueOnce(Response.json(commit(main)))
      .mockResolvedValueOnce(
        Response.json({
          status: "ahead",
          ahead_by: 1,
          behind_by: 0,
          base_commit: commit(running),
          merge_base_commit: commit("c".repeat(64)),
        }),
      ),
  );
  expect((await checkRevision(CANVAS_REPO, running)).status).toBe("unknown");
});
