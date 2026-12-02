// @vitest-environment jsdom
import "./setup";
import { act, render, waitFor } from "@testing-library/react";
import { useEffect, useState, type ReactNode } from "react";
import { PromptProvider } from "@markbase/ui/prompt-dialog";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { browserDocsPorts } from "../../src/ui/ports";
import type { Json } from "../../src/ui/local-store";
import { fakeNavigation, withNavigation } from "./fakes";

// Which vault the documents surface remembers as the one the person is in: the
// vault the URL names, never the first-vault stand-in it shows before the URL
// names one. That stand-in used to overwrite the stored vault, so opening the
// surface without ?vault always fell back to the first vault, and so did
// restoring the stand-in's tabs, which wrote it into the address bar after
// the remembered vault. The navigation here follows the address bar the way
// a shell's does; storage and the API are faked.

vi.mock("../../src/funnels", () => ({ docsFunnel: { track: () => {} } }));
const stored = new Map<string, string>();
const storedJson = new Map<string, Json>();
vi.mock("../../src/ui/local-store", async (real) => ({
  ...(await real<typeof import("../../src/ui/local-store")>()),
  readLocal: (k: string) => stored.get(k) ?? null,
  writeLocal: (k: string, v: string) => stored.set(k, v),
  readLocalJson: (k: string) => storedJson.get(k) ?? null,
  writeLocalJson: (k: string, v: Json) => storedJson.set(k, v),
}));

const { DocsShell } = await import("../../src/ui/docs-shell");

const VAULTS = [
  { id: "v1", name: "Work" },
  { id: "v2", name: "Personal" },
];

beforeEach(() => {
  stored.clear();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      const url = new URL(input, "http://localhost");
      const body = url.pathname === "/api/v1/vaults" ? { vaults: VAULTS } : url.pathname === "/api/v1/me/profile" ? { connect_modal_seen: true } : { docs: [], tabs: [], items: [] };
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    })
  );
});
afterEach(() => vi.unstubAllGlobals());

/** A navigation that, like the shells', re-reads the address bar when it is written. */
function LiveNavigation({ children }: { children: ReactNode }) {
  const [search, setSearch] = useState(window.location.search);
  const [pathname, setPathname] = useState(window.location.pathname);
  useEffect(() => {
    const { replaceState, pushState } = window.history;
    const sync = () => {
      setSearch(window.location.search);
      setPathname(window.location.pathname);
    };
    window.history.replaceState = function (this: History, ...a: Parameters<History["replaceState"]>) {
      replaceState.apply(this, a);
      sync();
    };
    window.history.pushState = function (this: History, ...a: Parameters<History["pushState"]>) {
      pushState.apply(this, a);
      sync();
    };
    return () => {
      window.history.replaceState = replaceState;
      window.history.pushState = pushState;
    };
  }, []);
  return withNavigation(fakeNavigation(search.replace(/^\?/, ""), { pathname }), children);
}

function shell(search: string, doc = "") {
  window.history.replaceState(null, "", `/dashboard/documents${doc ? `/${doc}` : ""}${search ? `?${search}` : ""}`);
  return (
    <LiveNavigation>
    <PromptProvider>
      <DocsShell
        userId="u1"
        userName="Ada"
        routing={{
          docUrl: (doc, vault) => `/dashboard/documents${doc ? `/${doc}` : ""}${vault ? `?vault=${vault}` : ""}`,
          idFromPath: (path) => path.split("/")[3] ?? null,
        }}
        ports={browserDocsPorts}
      >
        <div />
      </DocsShell>
    </PromptProvider>
    </LiveNavigation>
  );
}

describe("the documents surface's focused vault", () => {
  it("is remembered as the vault the URL names", async () => {
    render(shell("vault=v2"));
    await waitFor(() => expect(stored.get("mb:focusedVault")).toBe("v2"));
  });

  it("is not overwritten by the first vault before the URL names one", async () => {
    stored.set("mb:focusedVault", "v2");
    render(shell(""));
    await waitFor(() => expect(window.location.search).toBe("?vault=v2"));
    // Long enough for the tabs to be restored, which is what used to put the
    // first vault back in the address.
    await new Promise((r) => setTimeout(r, 100));
    expect(window.location.search).toBe("?vault=v2");
    expect(stored.get("mb:focusedVault")).toBe("v2");
  });
});

// Connections is a tab like a document's, for the vault in focus: it opens
// from its URL, keeps its title across a reload, and is never fetched as a
// document when the other tabs are warmed.
describe("the Connections tab", () => {
  it("opens from its URL in the vault the URL names", async () => {
    const { findByRole, getByRole } = render(shell("vault=v2", "connections"));
    expect(await findByRole("heading", { name: "Connections" })).toBeTruthy();
    // The tab is titled, though nothing has told the shell a document's title.
    expect(getByRole("button", { name: "Close Connections" })).toBeTruthy();
    expect(window.location.pathname).toBe("/dashboard/documents/connections");
    expect(window.location.search).toBe("?vault=v2");
  });

  it("opens from a link that names no vault, in the vault already open", async () => {
    const { findByRole } = render(shell("vault=v2"));
    // The vault is open, its tabs restored.
    await findByRole("button", { name: /Personal/ });
    await new Promise((r) => setTimeout(r, 100));
    // The rail's link: a path, and no ?vault.
    act(() => window.history.pushState(null, "", "/dashboard/documents/connections"));
    expect(await findByRole("heading", { name: "Connections" })).toBeTruthy();
    await waitFor(() => expect(window.location.search).toBe("?vault=v2"));
    expect(window.location.pathname).toBe("/dashboard/documents/connections");
  });

  it("numbers a link's history entry as a step, so Back steps the tab back", async () => {
    const { findByRole } = render(shell("vault=v2"));
    await findByRole("button", { name: /Personal/ });
    await new Promise((r) => setTimeout(r, 100));
    const before = (window.history.state as { mbSeq?: number }).mbSeq ?? -1;
    // A router's push: a new entry, with no number of the shell's.
    act(() => window.history.pushState(null, "", "/dashboard/documents/connections"));
    await findByRole("heading", { name: "Connections" });
    await waitFor(() => expect((window.history.state as { mbSeq?: number }).mbSeq).toBe(before + 1));
  });

  it("is restored beside documents, and never fetched as one", async () => {
    storedJson.set("mb:tabs:v2:v2", {
      v: 2,
      tabs: [
        { tabId: "t0", history: [{ docId: "d0", title: "Plan" }], index: 0, pinned: false },
        { tabId: "t1", history: [{ docId: "connections", title: "" }], index: 0, pinned: false },
        { tabId: "t2", history: [], index: -1, pinned: false },
      ],
      activeTabId: "t2",
      closed: [],
    });
    const { getByRole } = render(shell("vault=v2"));
    await waitFor(() => expect(getByRole("button", { name: "Close Plan" })).toBeTruthy());
    expect(getByRole("button", { name: "Close Connections" })).toBeTruthy();
    // The other tabs are warmed a moment after the restore.
    await new Promise((r) => setTimeout(r, 1_800));
    const fetched = vi.mocked(fetch).mock.calls.map(([u]) => String(u));
    expect(fetched.some((u) => u.includes("/docs/connections"))).toBe(false);
    expect(fetched.some((u) => u.includes("d0"))).toBe(true);
  });
});
