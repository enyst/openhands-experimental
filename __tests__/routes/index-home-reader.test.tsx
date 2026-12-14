/* eslint-disable i18next/no-literal-string -- test mocks intentionally use literal labels */
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useParams } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import IndexHome from "#/routes/index-home";
import {
  ARCHIVED_CONVERSATION_TAG_KEY,
  CONVERSATION_TAG_FLAG_VALUE,
} from "#/utils/conversation-tag-flags";

const state = vi.hoisted(() => ({
  isReader: true,
  items: [] as Array<{
    id: string;
    sandbox_status?: string | null;
    tags?: Record<string, string> | null;
  }>,
}));

vi.mock("#/hooks/query/use-member-sign-in", () => ({
  useIsReadMember: () => state.isReader,
}));
vi.mock("#/hooks/query/use-paginated-conversations", () => ({
  usePaginatedConversations: () => ({
    data: { pages: [{ items: state.items }] },
  }),
}));
vi.mock("#/routes/home", () => ({ default: () => <p>home</p> }));

function Opened() {
  return <p>opened {useParams().id}</p>;
}

function renderAtRoot() {
  render(
    <MemoryRouter initialEntries={["/"]}>
      <Routes>
        <Route path="/" element={<IndexHome />} />
        <Route path="/conversations/:id" element={<Opened />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("a read member at /", () => {
  beforeEach(() => {
    state.isReader = true;
    state.items = [];
  });

  it("opens the newest conversation the sidebar shows", () => {
    state.items = [
      { id: "gone", sandbox_status: "MISSING" },
      {
        id: "archived",
        tags: { [ARCHIVED_CONVERSATION_TAG_KEY]: CONVERSATION_TAG_FLAG_VALUE },
      },
      { id: "visible", sandbox_status: "RUNNING" },
    ];
    renderAtRoot();
    expect(screen.getByText("opened visible")).toBeInTheDocument();
  });

  it("stays on Home when every loaded row is hidden", () => {
    state.items = [{ id: "gone", sandbox_status: "MISSING" }];
    renderAtRoot();
    expect(screen.getByText("home")).toBeInTheDocument();
  });

  it("keeps Home for a writer", () => {
    state.isReader = false;
    state.items = [{ id: "visible" }];
    renderAtRoot();
    expect(screen.getByText("home")).toBeInTheDocument();
  });
});
