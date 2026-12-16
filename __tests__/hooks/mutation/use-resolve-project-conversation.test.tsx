import { renderHook, waitFor, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ProjectsService, {
  type Project,
} from "#/api/projects-service/projects-service.api";
import { __resetActiveStoreForTests } from "#/api/backend-registry/active-store";
import { ActiveBackendProvider } from "#/contexts/active-backend-context";
import { useResolveProjectConversation } from "#/hooks/mutation/use-resolve-project-conversation";

const projectsFlag = vi.hoisted(() => ({ enabled: true }));

vi.mock("#/hooks/query/use-experimental-features", () => ({
  useIsExperimentalFeatureEnabled: (key: string) =>
    key === "projects" && projectsFlag.enabled,
}));

const PROJECT_ID = "proj1";
const COORDINATOR_ID = "aaaa-1111";
const WORKER_ID = "bbbb-2222";

function project(overrides: Partial<Project> = {}): Project {
  return {
    id: PROJECT_ID,
    name: "OpenHands Auth",
    coordinator_conversation_id: COORDINATOR_ID,
    archived_at: null,
    ...overrides,
  } as unknown as Project;
}

function renderCommand(
  conversation: { id: string; tags: Record<string, string> } | undefined,
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: import("react").ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <ActiveBackendProvider>{children}</ActiveBackendProvider>
    </QueryClientProvider>
  );
  return renderHook(() => useResolveProjectConversation(conversation), {
    wrapper,
  });
}

describe("useResolveProjectConversation", () => {
  let getProject: ReturnType<typeof vi.spyOn>;
  let setResolved: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    getProject = vi
      .spyOn(ProjectsService, "getProject")
      .mockResolvedValue(project());
    setResolved = vi
      .spyOn(ProjectsService, "setConversationResolved")
      .mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    __resetActiveStoreForTests();
    projectsFlag.enabled = true;
  });

  it("resolves an open worker through the project's route", async () => {
    const { result } = renderCommand({
      id: WORKER_ID,
      tags: { project: PROJECT_ID },
    });
    await waitFor(() => expect(result.current).toBeDefined());

    expect(result.current?.resolved).toBe(false);
    act(() => result.current?.run());

    await waitFor(() =>
      expect(setResolved).toHaveBeenCalledWith(PROJECT_ID, WORKER_ID, true),
    );
  });

  it("reopens a resolved worker", async () => {
    const { result } = renderCommand({
      id: WORKER_ID,
      tags: { project: PROJECT_ID, resolved: "auto" },
    });
    await waitFor(() => expect(result.current).toBeDefined());

    expect(result.current?.resolved).toBe(true);
    act(() => result.current?.run());

    await waitFor(() =>
      expect(setResolved).toHaveBeenCalledWith(PROJECT_ID, WORKER_ID, false),
    );
  });

  it("is not offered on the coordinator, whatever its id form", async () => {
    const { result } = renderCommand({
      id: COORDINATOR_ID.replace(/-/g, ""),
      tags: { project: PROJECT_ID },
    });
    await waitFor(() => expect(getProject).toHaveBeenCalled());

    expect(result.current).toBeUndefined();
  });

  it("is not offered in an archived project", async () => {
    getProject.mockResolvedValue(
      project({ archived_at: "2026-12-10T00:00:00Z" } as Partial<Project>),
    );
    const { result } = renderCommand({
      id: WORKER_ID,
      tags: { project: PROJECT_ID },
    });
    await waitFor(() => expect(getProject).toHaveBeenCalled());

    expect(result.current).toBeUndefined();
  });

  it("goes away when Projects is turned off after the project loaded", async () => {
    const { result, rerender } = renderCommand({
      id: WORKER_ID,
      tags: { project: PROJECT_ID },
    });
    await waitFor(() => expect(result.current).toBeDefined());

    projectsFlag.enabled = false;
    rerender();

    expect(result.current).toBeUndefined();
  });

  it.each([
    ["outside a project", { id: WORKER_ID, tags: {} }, true],
    [
      "while Projects is off",
      { id: WORKER_ID, tags: { project: PROJECT_ID } },
      false,
    ],
  ])("is not offered %s", (_name, conversation, flag) => {
    projectsFlag.enabled = flag;
    const { result } = renderCommand(conversation);

    expect(result.current).toBeUndefined();
    expect(getProject).not.toHaveBeenCalled();
  });
});
