// @vitest-environment jsdom
import "./setup";
import { act, render, waitFor } from "@testing-library/react";
import { PromptProvider } from "@markbase/ui/prompt-dialog";
import { invalidateCache } from "@markbase/ui/app-cache";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { browserDocsPorts } from "../../src/ui/ports";
import type { Json } from "../../src/ui/local-store";
import { LiveNavigation } from "./fakes";

// A document view can ask for another document by id (a flag's quote from the
// other side of a conflict): the shell opens it in the tab the person is in.
// The view is a stand-in that keeps what it was handed; storage and the API
// are faked.

vi.mock("../../src/funnels", () => ({ docsFunnel: { track: () => {} } }));
const views: { docId: string; onOpenDoc?: (docId: string, title: string) => void }[] = [];
vi.mock("../../src/ui/doc-view", () => ({
  DocView: (props: { docId: string; onOpenDoc?: (docId: string, title: string) => void }) => {
    views.push(props);
    return <p data-testid="view">{props.docId}</p>;
  },
}));
// The workspace warms the open documents' snapshots; there is no realtime here.
vi.mock("../../src/ui/doc-crdt-pool", async (real) => ({
  ...(await real<typeof import("../../src/ui/doc-crdt-pool")>()),
  docCrdtPool: () => ({ join: () => null, release: () => {}, acquire: async () => ({}), prefetch: () => {} }),
}));
const storedJson = new Map<string, Json>();
vi.mock("../../src/ui/local-store", async (real) => ({
  ...(await real<typeof import("../../src/ui/local-store")>()),
  readLocal: () => null,
  writeLocal: () => {},
  readLocalJson: (k: string) => storedJson.get(k) ?? null,
  writeLocalJson: (k: string, v: Json) => storedJson.set(k, v),
}));

const { DocsShell } = await import("../../src/ui/docs-shell");

beforeEach(() => {
  views.length = 0;
  storedJson.clear();
  invalidateCache();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      const url = new URL(input, "http://localhost");
      const doc = /^\/api\/v1\/docs\/(d\d)$/.exec(url.pathname)?.[1];
      const body = doc
        ? { doc: { id: doc, title: doc, doc_json: { type: "doc", content: [] }, version: 1, content: "" }, capability: "editor", tabs: [{ id: doc, position: 0 }] }
        : url.pathname === "/api/v1/vaults"
          ? { vaults: [{ id: "v2", name: "Personal" }] }
          : url.pathname === "/api/v1/me/profile"
            ? { connect_modal_seen: true }
            : { docs: [], tabs: [], items: [] };
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    })
  );
});
afterEach(() => vi.unstubAllGlobals());

describe("a document asked for by id from inside a document view", () => {
  it("opens in the tab the person is in", async () => {
    storedJson.set("mb:tabs:v2:v2", {
      v: 2,
      tabs: [{ tabId: "t0", history: [{ docId: "d0", title: "Plan" }], index: 0, pinned: false }],
      activeTabId: "t0",
      closed: [],
    });
    window.history.replaceState(null, "", "/dashboard/documents/d0?vault=v2");
    const { findByText, getAllByRole } = render(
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
          >
            <div />
          </DocsShell>
        </PromptProvider>
      </LiveNavigation>
    );
    expect((await findByText("d0")).getAttribute("data-testid")).toBe("view");

    act(() => views.at(-1)!.onOpenDoc!("d5", "Pricing"));
    await waitFor(() => expect(window.location.pathname).toBe("/dashboard/documents/d5"));
    expect((await findByText("d5")).getAttribute("data-testid")).toBe("view");
    // The same tab, now on the other document: no second tab was opened.
    expect(getAllByRole("button", { name: /^Close / })).toHaveLength(1);
  });
});
