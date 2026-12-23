import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SidebarChannelsSection } from "#/components/features/sidebar/sidebar-channels";
import { NavigationProvider } from "#/context/navigation-context";
import DocumentsService from "#/api/projects-service/documents-service.api";
import { experimentalFeaturesService } from "#/api/experimental-features-service/experimental-features-service.api";

const member = vi.hoisted(() => ({ isReadMember: false }));
vi.mock("#/hooks/query/use-member-sign-in", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("#/hooks/query/use-member-sign-in")
  >()),
  useIsReadMember: () => member.isReadMember,
}));

const navigate = vi.fn();

function renderChannels(currentPath = "/conversations") {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MemoryRouter>
        <NavigationProvider
          value={{
            currentPath,
            conversationId: null,
            isNavigating: false,
            navigate,
          }}
        >
          <SidebarChannelsSection />
        </NavigationProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Channels in the sidebar", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    navigate.mockReset();
    member.isReadMember = false;
    vi.spyOn(
      experimentalFeaturesService,
      "listExperimentalFeatures",
    ).mockResolvedValue([
      { key: "projects", label: "Projects", description: "", enabled: true },
    ] as Awaited<
      ReturnType<typeof experimentalFeaturesService.listExperimentalFeatures>
    >);
  });

  it("lists channels with how many files each holds, linking to its page", async () => {
    vi.spyOn(DocumentsService, "listChannels").mockResolvedValue([
      { name: "marketing", artifact_count: 3 },
    ]);
    renderChannels();

    const link = await screen.findByRole("link", { name: /marketing/ });

    expect(link).toHaveAttribute("href", "/channels/marketing");
    expect(link).toHaveTextContent("3");
  });

  it("lets a write member create a channel and opens it", async () => {
    vi.spyOn(DocumentsService, "listChannels").mockResolvedValue([]);
    const create = vi
      .spyOn(DocumentsService, "createChannel")
      .mockResolvedValue({ name: "Strategy", artifact_count: 0 });
    renderChannels();

    await userEvent.click(await screen.findByTestId("sidebar-new-channel"));
    await userEvent.type(
      screen.getByTestId("sidebar-new-channel-input"),
      "Strategy{Enter}",
    );

    expect(create).toHaveBeenCalledWith("Strategy");
    expect(navigate).toHaveBeenCalledWith("/channels/Strategy");
  });

  it("gives a read member the channels and no way to change them", async () => {
    member.isReadMember = true;
    vi.spyOn(DocumentsService, "listChannels").mockResolvedValue([
      { name: "documents", artifact_count: 0 },
    ]);
    renderChannels();

    expect(
      await screen.findByRole("link", { name: /documents/ }),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("sidebar-new-channel")).toBeNull();
    expect(screen.queryByTestId("sidebar-channel-delete")).toBeNull();
  });

  it("leaves the page of a channel once it is deleted", async () => {
    vi.spyOn(DocumentsService, "listChannels").mockResolvedValue([
      { name: "People team", artifact_count: 1 },
    ]);
    const remove = vi
      .spyOn(DocumentsService, "deleteChannel")
      .mockResolvedValue(undefined);
    renderChannels("/channels/People%20team");

    await userEvent.click(await screen.findByTestId("sidebar-channel-delete"));
    await userEvent.click(
      within(screen.getByTestId("confirmation-modal")).getByTestId(
        "confirm-button",
      ),
    );

    await waitFor(() => expect(remove).toHaveBeenCalledWith("People team"));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/"));
  });

  it.each([
    "/channels/people%20TEAM",
    "/channels/people%20TEAM/",
    "/%63hannels/People%20team",
    "/channels/%20People%20team%20",
  ])("leaves the deleted channel at %s", async (path) => {
    vi.spyOn(DocumentsService, "listChannels").mockResolvedValue([
      { name: "People team", artifact_count: 1 },
    ]);
    vi.spyOn(DocumentsService, "deleteChannel").mockResolvedValue(undefined);
    renderChannels(path);

    await userEvent.click(await screen.findByTestId("sidebar-channel-delete"));
    await userEvent.click(
      within(screen.getByTestId("confirmation-modal")).getByTestId(
        "confirm-button",
      ),
    );

    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/"));
  });

  it("stays on another channel's page", async () => {
    vi.spyOn(DocumentsService, "listChannels").mockResolvedValue([
      { name: "People team", artifact_count: 1 },
    ]);
    const remove = vi
      .spyOn(DocumentsService, "deleteChannel")
      .mockResolvedValue(undefined);
    renderChannels("/channels/Launch");

    await userEvent.click(await screen.findByTestId("sidebar-channel-delete"));
    await userEvent.click(
      within(screen.getByTestId("confirmation-modal")).getByTestId(
        "confirm-button",
      ),
    );

    await waitFor(() => expect(remove).toHaveBeenCalledWith("People team"));
    expect(navigate).not.toHaveBeenCalledWith("/");
  });
});
