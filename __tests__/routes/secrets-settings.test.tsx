import * as memberGitHub from "#/api/member-github";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SecretsSettingsScreen } from "#/routes/secrets-settings";
import { SecretsService } from "#/api/secrets-service";

function renderSecretsSettingsScreen() {
  return render(<SecretsSettingsScreen />, {
    wrapper: ({ children }) => (
      <QueryClientProvider
        client={
          new QueryClient({
            defaultOptions: { queries: { retry: false } },
          })
        }
      >
        {children}
      </QueryClientProvider>
    ),
  });
}

describe("SecretsSettingsScreen", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("renders the OSS secrets list for local secrets management", async () => {
    // Mock getSecrets (used by useSearchSecrets internally)
    vi.spyOn(SecretsService, "getSecrets").mockResolvedValue([
      {
        name: "MY_SECRET",
        description: "Demo secret",
      },
    ]);

    renderSecretsSettingsScreen();

    await screen.findByTestId("secrets-settings-screen");
    expect(await screen.findByText("MY_SECRET")).toBeInTheDocument();
    expect(screen.getByTestId("add-secret-button")).toBeInTheDocument();
  });

  it("disables Add Secret submit until required fields are filled", async () => {
    vi.spyOn(SecretsService, "getSecrets").mockResolvedValue([]);
    const user = userEvent.setup();

    renderSecretsSettingsScreen();

    await screen.findByTestId("secrets-settings-screen");
    await user.click(screen.getByTestId("add-secret-button"));

    const submitButton = screen.getByTestId("submit-button");
    const nameInput = screen.getByTestId("name-input");
    const valueInput = screen.getByTestId("value-input");

    expect(submitButton).toBeDisabled();

    await user.type(nameInput, "MY_SECRET");
    expect(submitButton).toBeDisabled();

    await user.type(valueInput, "super-secret");
    expect(submitButton).not.toBeDisabled();
  });

  it("disables Edit Secret submit until a field changes", async () => {
    vi.spyOn(SecretsService, "getSecrets").mockResolvedValue([
      {
        name: "MY_SECRET",
        description: "Demo secret",
      },
    ]);
    const user = userEvent.setup();

    renderSecretsSettingsScreen();

    await screen.findByTestId("secrets-settings-screen");
    await screen.findByText("MY_SECRET");
    await user.click(screen.getByTestId("edit-secret-button"));

    const submitButton = screen.getByTestId("submit-button");
    const descriptionInput = screen.getByTestId("description-input");

    expect(submitButton).toBeDisabled();

    await user.type(descriptionInput, " updated");
    expect(submitButton).not.toBeDisabled();
  });
});
describe("protected GitHub ownership", () => {
  const row = { name: "GITHUB_TOKEN", scope: "gate:v1" };
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(SecretsService, "getSecrets").mockResolvedValue([
      row,
      { name: "ORDINARY" },
    ]);
    vi.spyOn(memberGitHub, "hostMetadata").mockResolvedValue([]);
    vi.spyOn(memberGitHub, "isMemberHost").mockReturnValue(true);
  });

  it("does not ask a reader to retry a writer-only action", async () => {
    const denied = new memberGitHub.WriterRequired();
    vi.spyOn(memberGitHub, "githubMetadata").mockRejectedValue(denied);
    vi.mocked(memberGitHub.hostMetadata).mockRejectedValue(denied);
    renderSecretsSettingsScreen();
    await screen.findByText("ORDINARY");
    await waitFor(() => expect(memberGitHub.hostMetadata).toHaveBeenCalled());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText("Delete GITHUB_TOKEN"),
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId("protected-open")).not.toBeInTheDocument();
  });

  it("edits the selected approved host in a write-only field", async () => {
    const user = userEvent.setup();
    const name = "OH_HOST_REPORTS";
    const grant = {
      name,
      host: "reports.example.test",
      path: "/v1/status",
      version: "a".repeat(43),
    };
    vi.spyOn(memberGitHub, "githubMetadata").mockResolvedValue(null);
    vi.mocked(memberGitHub.hostMetadata).mockResolvedValue([grant]);
    vi.mocked(SecretsService.getSecrets).mockResolvedValue([
      { name, scope: "gate:v1" },
    ]);
    vi.spyOn(memberGitHub, "changeRegistration").mockResolvedValue();
    renderSecretsSettingsScreen();
    await user.click(await screen.findByTestId("host-OH_HOST_REPORTS-open"));
    expect(screen.queryByLabelText("Delete " + name)).not.toBeInTheDocument();
    expect(screen.getByText(grant.host)).toBeVisible();
    expect(screen.getByText(grant.path)).toBeVisible();
    const field = screen.getByTestId("host-OH_HOST_REPORTS-token");
    expect(field).toHaveAttribute("type", "password");
    expect(field).toHaveValue("");
    await user.type(field, "fixture-example");
    await user.click(screen.getByTestId("host-OH_HOST_REPORTS-save"));
    expect(memberGitHub.changeRegistration).toHaveBeenCalledExactlyOnceWith(
      grant,
      "fixture-example",
    );
    expect(field).toHaveValue("");
  });

  it("closes a draft or delete prompt when a slot changes destination or generation", async () => {
    const user = userEvent.setup();
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const name = "OH_HOST_REPORTS";
    const grant = {
      name,
      host: "reports.example.test",
      path: "/v1/status",
      version: null,
    };
    const refresh = async (next: memberGitHub.HostRegistration) => {
      vi.mocked(memberGitHub.hostMetadata).mockResolvedValue([next]);
      await client.invalidateQueries({ queryKey: ["protected-hosts"] });
    };
    vi.spyOn(memberGitHub, "githubMetadata").mockResolvedValue(null);
    vi.mocked(memberGitHub.hostMetadata).mockResolvedValue([grant]);
    vi.spyOn(memberGitHub, "changeRegistration").mockResolvedValue();
    render(
      <QueryClientProvider client={client}>
        <SecretsSettingsScreen />
      </QueryClientProvider>,
    );
    const edit = "host-OH_HOST_REPORTS-open";
    const field = "host-OH_HOST_REPORTS-token";
    await user.click(await screen.findByTestId(edit));
    await user.type(screen.getByTestId(field), "fixture-example");
    const changed = { ...grant, host: "feed.example.test" };
    await refresh(changed);
    await screen.findByText(changed.host);
    expect(screen.queryByTestId(field)).not.toBeInTheDocument();
    await user.click(screen.getByTestId(edit));
    expect(screen.getByTestId(field)).toHaveValue("");
    await refresh({ ...changed, version: "a".repeat(43) });
    await user.click(await screen.findByTestId("host-OH_HOST_REPORTS-delete"));
    await screen.findByTestId("confirm-button");
    await refresh({ ...changed, version: "b".repeat(43) });
    await waitFor(() =>
      expect(screen.queryByTestId("confirm-button")).not.toBeInTheDocument(),
    );
    expect(memberGitHub.changeRegistration).not.toHaveBeenCalled();
  });

  it("keeps ordinary unlink actions hidden during a slow native lookup and on failure", async () => {
    let fail: (error: Error) => void = () => {};
    vi.spyOn(memberGitHub, "githubMetadata").mockImplementation(
      () =>
        new Promise((_, reject) => {
          fail = reject;
        }),
    );
    renderSecretsSettingsScreen();
    await screen.findByText("ORDINARY");
    expect(
      screen.queryByLabelText("Delete GITHUB_TOKEN"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText("Edit GITHUB_TOKEN"),
    ).not.toBeInTheDocument();
    fail(new Error("unavailable"));
    await screen.findByRole("alert");
    expect(
      screen.queryByLabelText("Delete GITHUB_TOKEN"),
    ).not.toBeInTheDocument();
    expect(screen.getByLabelText("Delete ORDINARY")).toBeEnabled();
  });

  it("restores the existing reference path on an unconfigured host", async () => {
    vi.spyOn(memberGitHub, "githubMetadata").mockResolvedValue(null);
    renderSecretsSettingsScreen();
    expect(await screen.findByLabelText("Edit GITHUB_TOKEN")).toBeEnabled();
    expect(screen.getByLabelText("Delete GITHUB_TOKEN")).toBeEnabled();
  });

  it("waits for unlink and refresh before releasing a managed slot", async () => {
    const user = userEvent.setup();
    vi.spyOn(memberGitHub, "githubMetadata")
      .mockResolvedValueOnce({
        host: "api.github.com",
        repository: "lab/sample",
        version: "a".repeat(43),
      })
      .mockResolvedValue(null);
    vi.spyOn(memberGitHub, "changeRegistration").mockResolvedValue();
    let done: () => void = () => {};
    vi.mocked(SecretsService.getSecrets)
      .mockResolvedValueOnce([row])
      .mockImplementation(
        () =>
          new Promise((resolve) => {
            done = () => resolve([]);
          }),
      );
    renderSecretsSettingsScreen();
    await user.click(await screen.findByTestId("protected-delete"));
    await user.click(screen.getByTestId("confirm-button"));
    await waitFor(() =>
      expect(memberGitHub.githubMetadata).toHaveBeenCalledTimes(2),
    );
    expect(
      screen.queryByLabelText("Delete GITHUB_TOKEN"),
    ).not.toBeInTheDocument();
    done();
    await screen.findByTestId("secrets-empty");
  });
});
