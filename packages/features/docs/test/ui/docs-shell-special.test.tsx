// @vitest-environment jsdom
import "./setup";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PromptProvider } from "@markbase/ui/prompt-dialog";
import { invalidateCache } from "@markbase/ui/app-cache";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { browserDocsPorts } from "../../src/ui/ports";
import type { Json } from "../../src/ui/local-store";
import { LiveNavigation } from "./fakes";

// Leaving the Connections tab through the rail's Documents, a link with no
// document in it: the tab steps back to the document it showed, or closes
// when it showed none. It used to show Connections again, so Documents did
// nothing. The workspace is a stand-in that says what the shell asked it to
// show; storage and the API are faked.

const vaultsShown: (string | null)[] = [];
let vaults = [{ id: "v2", name: "Personal" }];
vi.mock("../../src/funnels", () => ({ docsFunnel: { track: () => {} } }));
vi.mock("../../src/ui/docs-workspace", () => ({
  DocsWorkspace: ({ vaultId, activeId, special, onExpandSidebar }: { vaultId: string | null; activeId: string | null; special?: string | null; onExpandSidebar: () => void }) => {
    vaultsShown.push(vaultId);
    return (
      <>
        <p data-testid="showing">{special ?? activeId ?? "nothing"}</p>
        <button onClick={onExpandSidebar}>Show documents</button>
      </>
    );
  },
}));
const stored = new Map<string, string>();
const storedJson = new Map<string, Json>();
vi.mock("../../src/ui/local-store", async (real) => ({
  ...(await real<typeof import("../../src/ui/local-store")>()),
  readLocal: (k: string) => stored.get(k) ?? null,
  writeLocal: (k: string, v: string) => stored.set(k, v),
  readLocalJson: (k: string) => storedJson.get(k) ?? null,
  writeLocalJson: (k: string, v: Json) => storedJson.set(k, v),
}));

let docs: { id: string; title: string; path: string }[] = [];
const { DocsShell } = await import("../../src/ui/docs-shell");

beforeEach(() => {
  stored.clear();
  storedJson.clear();
  invalidateCache();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      const url = new URL(input, "http://localhost");
      const body =
        url.pathname === "/api/v1/vaults"
          ? { vaults }
          : url.pathname === "/api/v1/me/profile"
            ? { connect_modal_seen: true }
            : { docs: url.pathname === "/api/v1/docs" && url.searchParams.get("vault") ? docs : [], tabs: [], items: [] };
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    })
  );
});
afterEach(() => vi.unstubAllGlobals());

function shell(doc: string) {
  window.history.replaceState(null, "", `/dashboard/documents/${doc}?vault=v2`);
  return (
    <LiveNavigation>
      <PromptProvider>
        <DocsShell
          userId="u1"
          userName="Ada"
          routing={{
            docUrl: (d, vault) => `/dashboard/documents${d ? `/${d}` : ""}${vault ? `?vault=${vault}` : ""}`,
            idFromPath: (path) => path.split("/")[3] ?? null,
          }}
          ports={browserDocsPorts}
          notice={<p>an update waits</p>}
        >
          <div />
        </DocsShell>
      </PromptProvider>
    </LiveNavigation>
  );
}

const showing = () => screen.getByTestId("showing").textContent;

describe("the rail's Documents, from the Connections tab", () => {
  it("steps the tab back to the document it showed", async () => {
    storedJson.set("mb:tabs:v2:v2", {
      v: 2,
      tabs: [{ tabId: "t0", history: [{ docId: "d0", title: "Plan" }, { docId: "connections", title: "" }], index: 1, pinned: false }],
      activeTabId: "t0",
      closed: [],
    });
    render(shell("connections"));
    await waitFor(() => expect(showing()).toBe("connections"));
    act(() => window.history.pushState(null, "", "/dashboard/documents"));
    await waitFor(() => expect(showing()).toBe("d0"));
    await waitFor(() => expect(window.location.pathname + window.location.search).toBe("/dashboard/documents/d0?vault=v2"));
  });

  it("closes the tab when it showed no document before", async () => {
    render(shell("connections"));
    await waitFor(() => expect(showing()).toBe("connections"));
    act(() => window.history.pushState(null, "", "/dashboard/documents"));
    await waitFor(() => expect(showing()).toBe("nothing"));
    await waitFor(() => expect(window.location.pathname + window.location.search).toBe("/dashboard/documents?vault=v2"));
  });
});

describe("the rail's Permissions", () => {
  // The agent panel is the vault's: another one for a moment ends its conversation.
  it("opens in the vault shown, and never in another on the way", async () => {
    vaults = [{ id: "v1", name: "First" }, { id: "v2", name: "Personal" }];
    render(shell(""));
    await screen.findByRole("button", { name: "Personal" });
    vaultsShown.length = 0;
    act(() => window.history.pushState(null, "", "/dashboard/documents/permissions"));
    await waitFor(() => expect(showing()).toBe("permissions"));
    await waitFor(() => expect(window.location.search).toBe("?vault=v2"));
    expect(new Set(vaultsShown)).toEqual(new Set(["v2"]));
    vaults = [{ id: "v2", name: "Personal" }];
  });
});

describe("the shell's notice", () => {
  it("sits above the vault switcher, and comes and goes with the sidebar", async () => {
    render(shell("connections"));
    const switcher = await screen.findByRole("button", { name: "Personal" });
    const notice = screen.getByText("an update waits");
    expect(notice.compareDocumentPosition(switcher) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(notice.closest("aside")).toBe(switcher.closest("aside"));
    const toggle = () => act(() => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "\\", metaKey: true })));
    toggle();
    expect(screen.queryByText("an update waits")).toBeNull();
    toggle();
    expect(screen.getByText("an update waits")).toBeTruthy();
  });
});

describe("the file list on a phone", () => {
  const width = window.innerWidth;
  beforeEach(() => {
    window.innerWidth = 390;
    docs = [{ id: "d7", title: "Roadmap", path: "Roadmap.md" }];
  });
  afterEach(() => {
    window.innerWidth = width;
    docs = [];
  });

  it("opens over the document, and closes on the document picked in it", async () => {
    render(shell("connections"));
    await waitFor(() => expect(showing()).toBe("connections"));
    expect(screen.queryByRole("dialog", { name: "Documents" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show documents" }));
    expect(await screen.findByRole("dialog", { name: "Documents" })).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Roadmap" }));
    await waitFor(() => expect(showing()).toBe("d7"));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Documents" })).toBeNull());
    expect(stored.has("mb:docsSidebarOpen")).toBe(false);
  });
});
