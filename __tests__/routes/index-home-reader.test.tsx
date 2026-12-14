/* eslint-disable i18next/no-literal-string -- test mocks intentionally use literal labels */
import React from "react";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useParams } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import IndexHome from "#/routes/index-home";
import {
  ARCHIVED_CONVERSATION_TAG_KEY,
  CONVERSATION_TAG_FLAG_VALUE,
} from "#/utils/conversation-tag-flags";

type Row = {
  id: string;
  sandbox_status?: string | null;
  tags?: Record<string, string> | null;
};

const state = vi.hoisted(() => ({
  isReader: true,
  items: [] as Row[],
  // Pages the server still has after the first one.
  laterPages: [] as Row[][],
  failNextPage: false,
  pageRequests: 0,
}));

vi.mock("#/hooks/query/use-member-sign-in", () => ({
  useIsReadMember: () => state.isReader,
}));
vi.mock("#/hooks/query/use-paginated-conversations", () => ({
  usePaginatedConversations: () => {
    const [pages, setPages] = React.useState(() => [state.items]);
    const [failed, setFailed] = React.useState(false);
    return {
      data: { pages: pages.map((items) => ({ items })) },
      hasNextPage: pages.length <= state.laterPages.length,
      isFetchingNextPage: false,
      isFetchNextPageError: failed,
      fetchNextPage: async () => {
        state.pageRequests += 1;
        if (state.failNextPage) {
          setFailed(true);
          return;
        }
        setPages((loaded) => [...loaded, state.laterPages[loaded.length - 1]]);
      },
    };
  },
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
    state.laterPages = [];
    state.failNextPage = false;
    state.pageRequests = 0;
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

  it("reads further pages until it finds a visible conversation", async () => {
    state.items = [{ id: "gone", sandbox_status: "MISSING" }];
    state.laterPages = [
      [{ id: "also-gone", sandbox_status: "MISSING" }],
      [{ id: "visible" }],
    ];
    renderAtRoot();
    expect(await screen.findByText("opened visible")).toBeInTheDocument();
  });

  it("falls back to Home once the list ends with nothing visible", async () => {
    state.items = [{ id: "gone", sandbox_status: "MISSING" }];
    state.laterPages = [[{ id: "also-gone", sandbox_status: "MISSING" }]];
    renderAtRoot();
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(screen.getByText("home")).toBeInTheDocument();
  });

  it("asks for a failed page only once and stays on Home", async () => {
    state.items = [{ id: "gone", sandbox_status: "MISSING" }];
    state.laterPages = [[{ id: "visible" }]];
    state.failNextPage = true;
    renderAtRoot();
    await new Promise((resolve) => {
      setTimeout(resolve, 20);
    });
    expect(state.pageRequests).toBe(1);
    expect(screen.getByText("home")).toBeInTheDocument();
  });

  it("keeps Home for a writer", () => {
    state.isReader = false;
    state.items = [{ id: "visible" }];
    renderAtRoot();
    expect(screen.getByText("home")).toBeInTheDocument();
  });
});
