import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DocumentThreads } from "#/components/features/documents/document-threads";
import DocumentsService, {
  type ArtifactThread,
} from "#/api/projects-service/documents-service.api";

const NOW = new Date().toISOString();

const thread = (
  id: string,
  fields: Partial<ArtifactThread> = {},
): ArtifactThread => ({
  id,
  parent_id: null,
  version: 1,
  anchor: { quote: `quote ${id}`, prefix: "", suffix: "" },
  body: `Comment ${id}`,
  by: "member:ana",
  by_name: "Ana",
  created_at: NOW,
  resolved_at: null,
  resolved_by: null,
  resolved_by_name: null,
  replies: [],
  outdated: false,
  ...fields,
});

function renderThreads(
  props: Partial<React.ComponentProps<typeof DocumentThreads>> = {},
) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <DocumentThreads
        projectId="p1"
        name="plan.md"
        version={2}
        threads={[]}
        located={null}
        activeThreadId={null}
        onActivate={() => {}}
        selection={null}
        onCommented={() => {}}
        canWrite
        canComment
        {...props}
      />
    </QueryClientProvider>,
  );
}

describe("DocumentThreads", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("starts a thread on the selected text, on the version shown", async () => {
    const add = vi
      .spyOn(DocumentsService, "addComment")
      .mockResolvedValue(thread("new"));
    const anchor = { quote: "ship in May", prefix: "We ", suffix: "." };
    renderThreads({ selection: { anchor } });

    const composer = screen.getByTestId("document-comment-composer");
    await userEvent.type(within(composer).getByRole("textbox"), "Too early?");
    await userEvent.click(
      screen.getByTestId("document-comment-composer-submit"),
    );

    expect(add).toHaveBeenCalledWith("p1", "plan.md", {
      body: "Too early?",
      version: 2,
      anchor,
    });
  });

  it("lets a write member resolve any thread and reopen a resolved one", async () => {
    const setResolved = vi
      .spyOn(DocumentsService, "setThreadResolved")
      .mockResolvedValue(thread("a"));
    renderThreads({
      threads: [
        thread("a", { by: "conversation:c1", by_name: null }),
        thread("b", {
          resolved_at: NOW,
          resolved_by: "conversation:c1",
          resolved_by_name: "Editor",
        }),
      ],
    });

    await userEvent.click(screen.getByTestId("document-thread-resolve"));
    await userEvent.click(screen.getByTestId("document-show-resolved"));
    await userEvent.click(screen.getByTestId("document-thread-reopen"));

    expect(setResolved).toHaveBeenNthCalledWith(1, "p1", "plan.md", "a", true);
    expect(setResolved).toHaveBeenNthCalledWith(2, "p1", "plan.md", "b", false);
  });

  it("shows a read member every thread and no way to change one", () => {
    renderThreads({
      canWrite: false,
      selection: {
        anchor: { quote: "x", prefix: "", suffix: "" },
      },
      threads: [thread("a", { replies: [thread("r", { parent_id: "a" })] })],
    });

    expect(screen.getByText("Comment a")).toBeInTheDocument();
    expect(screen.getByTestId("document-reply")).toBeInTheDocument();
    expect(screen.queryByTestId("document-comment-composer")).toBeNull();
    expect(screen.queryByTestId("document-thread-resolve")).toBeNull();
    expect(screen.queryByTestId("document-thread-reply")).toBeNull();
  });

  it("marks a thread outdated when the shown version lost its quote", () => {
    renderThreads({
      threads: [thread("kept"), thread("gone")],
      located: new Set(["kept"]),
    });

    const [kept, gone] = screen.getAllByTestId("document-thread");
    expect(kept).toHaveAttribute("data-outdated", "false");
    expect(gone).toHaveAttribute("data-outdated", "true");
  });
});
