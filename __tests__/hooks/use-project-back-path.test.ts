import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useProjectBackPath } from "#/hooks/use-project-back-path";
import { useProjectsNavStore } from "#/stores/projects-nav-store";

const state = vi.hoisted(() => ({ isReader: false }));

vi.mock("#/hooks/query/use-member-sign-in", () => ({
  useIsReadMember: () => state.isReader,
}));

function backPathFrom(pathOutsideProject: string, isReader: boolean) {
  state.isReader = isReader;
  useProjectsNavStore.setState({ pathOutsideProject });
  return renderHook(() => useProjectBackPath()).result.current;
}

describe("useProjectBackPath", () => {
  afterEach(() => useProjectsNavStore.setState({ pathOutsideProject: "/" }));

  it("leads a writer back to the remembered page, Home included", () => {
    expect(backPathFrom("/", false)).toBe("/");
    expect(backPathFrom("/conversations/abc", false)).toBe(
      "/conversations/abc",
    );
  });

  // A reader's `/` redirects to their latest conversation, which can be the
  // project conversation they are leaving: Back would only reload it.
  it("sends a reader to /conversations instead of /", () => {
    expect(backPathFrom("/", true)).toBe("/conversations");
  });

  it("keeps a reader's remembered page outside the project", () => {
    expect(backPathFrom("/conversations/abc", true)).toBe(
      "/conversations/abc",
    );
  });
});
