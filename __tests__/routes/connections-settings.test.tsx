import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "test-utils";
import ConnectionsSettingsScreen from "#/routes/connections-settings";
import {
  membersService,
  MembersServiceError,
} from "#/api/members-service/members-service.api";
import type {
  Connection,
  MemberRole,
} from "#/api/members-service/members-service.types";

const slack: Connection = {
  id: "slack",
  status: "connected",
  team: "QA Workshop",
  people: [
    { id: "U1", name: "dana" },
    { id: "U2", name: "Doe, Rosa" },
  ],
  problem: null,
};

function open({
  role = "write",
  connections = [],
  ...rest
}: {
  role?: MemberRole;
  connections?: Connection[];
  keyring_missing?: string;
} = {}) {
  vi.spyOn(membersService, "getMemberSession").mockResolvedValue({
    signInAvailable: true,
    member: {
      id: "m",
      display_name: "Ada",
      avatar_url: null,
      role,
      is_guest: false,
    },
  });
  vi.spyOn(membersService, "listConnections").mockResolvedValue({
    connections,
    keyring_missing: null,
    slack_app_url: "https://api.slack.com/apps?new_app=1",
    ...rest,
  });
  renderWithProviders(<ConnectionsSettingsScreen />);
}

describe("Connections settings", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("connects Slack with its two tokens and the people listed, and shows why the host refused", async () => {
    const user = userEvent.setup();
    const connect = vi
      .spyOn(membersService, "connectSlack")
      .mockRejectedValue(
        new MembersServiceError("Nobody is called @nobody.", 400, "invalid"),
      );
    open();
    await user.click(await screen.findByTestId("open-slack"));
    expect(screen.getByRole("link")).toHaveAttribute(
      "href",
      "https://api.slack.com/apps?new_app=1",
    );
    await user.type(screen.getByTestId("slack-bot-token"), "xoxb-1");
    await user.type(screen.getByTestId("slack-app-token"), "xapp-1");
    // Nobody is allowed until someone is named.
    expect(screen.getByTestId("connect-slack-submit")).toBeDisabled();
    await user.type(screen.getByTestId("who-names"), "@dana, @nobody,");
    await user.click(screen.getByTestId("connect-slack-submit"));
    expect(connect).toHaveBeenCalledWith({
      bot_token: "xoxb-1",
      app_token: "xapp-1",
      people: ["@dana", "@nobody"],
    });
    expect(await screen.findByTestId("connect-slack-error")).toHaveTextContent(
      "Nobody is called @nobody.",
    );
  });

  it("changes who can use it, keeping people already allowed, and pauses and disconnects", async () => {
    const user = userEvent.setup();
    const update = vi
      .spyOn(membersService, "updateSlack")
      .mockResolvedValue({ connections: [slack] });
    const disconnect = vi
      .spyOn(membersService, "disconnectSlack")
      .mockResolvedValue({ connections: [] });
    open({ connections: [slack] });
    await user.click(await screen.findByTestId("open-slack"));
    // A name with a comma would read as two people, so it shows as an ID.
    expect(screen.getByTestId("who-names")).toHaveValue("dana, U2");
    expect(screen.getByTestId("save-people")).toBeDisabled();
    await user.type(screen.getByTestId("who-names"), ", grace");
    await user.click(screen.getByTestId("save-people"));
    expect(update).toHaveBeenLastCalledWith({ people: ["U1", "U2", "grace"] });
    await user.click(screen.getByTestId("who-everyone"));
    await user.click(screen.getByTestId("save-people"));
    expect(update).toHaveBeenLastCalledWith({ people: "everyone" });
    await user.click(screen.getByTestId("pause-slack"));
    expect(update).toHaveBeenLastCalledWith({ paused: true });

    await user.click(screen.getByTestId("disconnect-slack"));
    expect(disconnect).not.toHaveBeenCalled();
    await user.click(screen.getByTestId("confirm-button"));
    expect(disconnect).toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.queryByTestId("manage-slack")).toBeNull(),
    );
  });

  it("shows read members what is connected, with nothing to press", async () => {
    open({
      role: "read",
      connections: [{ id: "slack", status: "connected", team: "QA Workshop" }],
    });
    expect(await screen.findByTestId("slack-status")).toHaveTextContent(
      "CONNECTIONS$CONNECTED",
    );
    await waitFor(() =>
      expect(membersService.getMemberSession).toHaveBeenCalled(),
    );
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("says why Slack stopped", async () => {
    open({
      connections: [{ ...slack, status: "stopped", problem: "agent_key" }],
    });
    expect(await screen.findByTestId("slack-status")).toHaveTextContent(
      "CONNECTIONS$STOPPED_KEY",
    );
  });

  it("can't connect on a host without a keyring", async () => {
    open({ keyring_missing: "there is no D-Bus session." });
    expect(await screen.findByTestId("no-keyring")).toBeInTheDocument();
    expect(screen.getByTestId("open-slack")).toBeDisabled();
  });
});
