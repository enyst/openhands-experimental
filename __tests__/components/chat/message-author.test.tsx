import { screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createUserMessageEvent, renderWithProviders } from "test-utils";
import { membersService } from "#/api/members-service/members-service.api";
import type { MemberSession } from "#/api/members-service/members-service.types";
import { Messages } from "#/components/conversation-events/chat/messages";
import { useEventStore } from "#/stores/use-event-store";
import type { MessageEvent } from "#/types/agent-server/core";

const prompt = (
  id: string,
  author: MessageEvent["author"],
  sender: string | null = null,
) => ({ ...createUserMessageEvent(id), author, sender }) as MessageEvent;

const engel = { id: "member:1", name: "Engel" };
const vasco = { id: "member:2", name: "Vasco" };
const agent = { id: "member:agent:9", name: "Grumpy" };

const show = async (events: MessageEvent[], me: string | null) => {
  const getSession = vi
    .spyOn(membersService, "getMemberSession")
    .mockResolvedValue({
      signInAvailable: me !== null,
      member: me === null ? null : { id: me },
    } as MemberSession);
  useEventStore.getState().clearEvents();
  useEventStore.getState().addEvents(events);
  renderWithProviders(<Messages messages={events} allEvents={events} />);
  await waitFor(() =>
    expect(screen.getAllByTestId("user-message")).toHaveLength(events.length),
  );
  if (events.some((event) => event.author && !event.sender)) {
    await waitFor(() => expect(getSession).toHaveBeenCalled());
    await getSession.mock.results[0].value;
  }
};

const names = () =>
  screen.queryAllByTestId("message-author").map((el) => el.textContent);

describe("Prompt author names", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("names every sender, an agent too, once several have prompted", async () => {
    await show(
      [prompt("a", engel), prompt("b", vasco), prompt("c", agent)],
      "1",
    );
    await waitFor(() => expect(names()).toEqual(["Engel", "Vasco", "Grumpy"]));
  });

  it("names the only sender to someone else reading along", async () => {
    await show([prompt("a", engel)], "2");
    await waitFor(() => expect(names()).toEqual(["Engel"]));
  });

  it("shows no name to a member alone in their conversation", async () => {
    await show([prompt("a", engel), prompt("b", engel)], "1");
    await waitFor(() => expect(names()).toEqual([]));
  });

  it("shows no name on older prompts or ones a conversation sent", async () => {
    await show(
      [
        prompt("a", undefined),
        prompt("b", vasco, `conversation:${"0".repeat(32)}`),
      ],
      "1",
    );
    expect(names()).toEqual([]);
  });
});
