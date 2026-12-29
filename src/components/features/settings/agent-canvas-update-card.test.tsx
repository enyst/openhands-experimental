import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AgentCanvasUpdateCard } from "./agent-canvas-update-card";
import { AgentCanvasVersionTile } from "./agent-canvas-version-tile";

const { locked, check, backendVersions } = vi.hoisted(() => ({
  locked: vi.fn(() => null as string | null),
  check: vi.fn(),
  backendVersions: vi.fn(),
}));
vi.mock("#/api/canvas-revision", () => ({ CANVAS_REVISION: "a".repeat(64) }));
vi.mock("#/api/agent-canvas-updates", async (original) => ({
  ...(await original<typeof import("#/api/agent-canvas-updates")>()),
  checkRevision: check,
}));
vi.mock("#/api/agent-server-config", async (original) => ({
  ...(await original<typeof import("#/api/agent-server-config")>()),
  getLockedCloudHost: locked,
}));
vi.mock("#/api/running-versions-service", () => ({
  default: { getBackendVersions: backendVersions },
}));

vi.mock("#/contexts/active-backend-context", () => ({
  useActiveBackend: () => ({
    backend: {
      kind: "local",
      id: "default-local",
      host: "https://custom.example",
    },
  }),
}));

function renderCard() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <AgentCanvasUpdateCard />
      <AgentCanvasVersionTile hideWhenUpToDate />
    </QueryClientProvider>,
  );
}

afterEach(() => vi.resetAllMocks());

it("shares results and removes the sidebar update after a failed recheck", async () => {
  check
    .mockResolvedValueOnce({
      status: "newer",
      running: { sha: "a".repeat(64) },
      main: { sha: "b".repeat(64), title: "New previews" },
    })
    .mockResolvedValue({ status: "unknown" });
  renderCard();
  fireEvent.click(await screen.findByTestId("agent-canvas-version-tile"));
  expect(screen.getByTestId("agent-canvas-update-toggle")).toHaveTextContent(
    "New previews",
  );
  expect(screen.getByRole("dialog")).not.toHaveTextContent(/[ab]{10}/);
  expect(check).toHaveBeenCalledTimes(1);
  expect(backendVersions).not.toHaveBeenCalled();
  fireEvent.click(screen.getByTestId("agent-canvas-update-check-button"));
  await waitFor(() =>
    expect(screen.queryByTestId("agent-canvas-version-tile")).toBeNull(),
  );
  expect(screen.queryByTestId("agent-canvas-update-badge")).toBeNull();
  fireEvent.click(screen.getByTestId("close-agent-canvas-update-modal"));
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("does not check locked cloud installations", () => {
  locked.mockReturnValue("https://app.openhands.dev");
  renderCard();
  expect(screen.queryByTestId("agent-canvas-update-card")).toBeNull();
  expect(check).not.toHaveBeenCalled();
});
