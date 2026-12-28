// @vitest-environment jsdom
import "./setup";
import { act, render, waitFor } from "@testing-library/react";
import { PromptProvider } from "@markbase/ui/prompt-dialog";
import { invalidateCache, refreshGet } from "@markbase/ui/app-cache";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { browserDocsPorts } from "../../src/ui/ports";
import type { Json } from "../../src/ui/local-store";
import { useContext } from "react";
import { LinkTitles, type LinkTitle } from "../../src/ui/wiki-link";
import { LiveNavigation } from "./fakes";

// A citation clicked in a document view, `[GPU machines](infra/gpus.md): "…"`:
// the shell opens the cited document, named by path or by id, and asks for its
// quote to be shown. The view is a stand-in that keeps what it was handed;
// storage, the API and the quote jump are faked.

vi.mock("../../src/funnels", () => ({ docsFunnel: { track: () => {} } }));
type ViewProps = { docId: string; onOpenWikiLink?: (target: string, intent: "current" | "new", quote?: string) => void };
const views: (ViewProps & { titleOf: LinkTitle })[] = [];
const jumps: { docId: string; quote: string }[] = [];
vi.mock("../../src/ui/quote-jump", async (real) => ({
  ...(await real<typeof import("../../src/ui/quote-jump")>()),
  requestQuoteJump: (jump: { docId: string; quote: string }) => jumps.push(jump),
}));
vi.mock("../../src/ui/doc-view", () => ({
  DocView: (props: ViewProps) => {
    views.push({ ...props, titleOf: useContext(LinkTitles) });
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

const said: string[] = [];
vi.mock("sonner", () => ({ toast: Object.assign((words: string) => said.push(words), { error: () => {}, success: () => {} }) }));
/** Documents an agent made after the page was opened. */
let made: { id: string; path: string; title: string }[] = [];

const { DocsShell } = await import("../../src/ui/docs-shell");

beforeEach(() => {
  views.length = 0;
  jumps.length = 0;
  storedJson.clear();
  invalidateCache();
  said.length = 0;
  made = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      const url = new URL(input, "http://localhost");
      const doc = /^\/api\/v1\/docs\/(d\d)$/.exec(url.pathname)?.[1];
      const body = doc
        ? { doc: { id: doc, title: `Title of ${doc}`, doc_json: { type: "doc", content: [] }, version: 1, content: "" }, capability: "editor", tabs: [{ id: doc, position: 0 }] }
        : url.pathname === "/api/v1/docs" && url.searchParams.get("vault") === "v2"
          ? { docs: [{ id: "d5", path: "infra/gpus.md", title: "GPU machines" }, { id: "d7", path: "ops.md", title: "Ops" }, ...made] }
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

describe("a citation clicked in a document view", () => {
  it("opens the cited document by path or id, and asks for its quote only when there is one", async () => {
    storedJson.set("mb:tabs:v2:v2", {
      v: 2,
      tabs: [{ tabId: "t0", history: [{ docId: "d0", title: "Plan" }], index: 0, pinned: false }],
      activeTabId: "t0",
      closed: [],
    });
    window.history.replaceState(null, "", "/dashboard/documents/d0?vault=v2");
    const { findByText } = render(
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
    await findByText("d0");
    // The vault's documents load after the first view: wait for the path to resolve.
    await waitFor(() => {
      act(() => void views.at(-1)!.onOpenWikiLink!("infra/gpus.md", "current", "eval host: H200"));
      expect(window.location.pathname).toBe("/dashboard/documents/d5");
    });
    expect(jumps).toEqual([{ docId: "d5", quote: "eval host: H200" }]);

    act(() => void views.at(-1)!.onOpenWikiLink!("d7", "current"));
    await waitFor(() => expect(window.location.pathname).toBe("/dashboard/documents/d7"));
    expect(jumps).toHaveLength(1);

    // An id as the editor hands it over: read against the page's URL.
    act(() => void views.at(-1)!.onOpenWikiLink!("dashboard/documents/d5", "current", "q2"));
    await waitFor(() => expect(window.location.pathname).toBe("/dashboard/documents/d5"));
    expect(jumps.at(-1)).toEqual({ docId: "d5", quote: "q2" });

    act(() => void views.at(-1)!.onOpenWikiLink!("nowhere.md", "current", "q"));
    await waitFor(() => expect(said).toEqual(["The document this came from is not in this vault anymore."]));
    act(() => void views.at(-1)!.onOpenWikiLink!("nowhere", "current"));
    await waitFor(() => expect(said.at(-1)).toBe('No document called "nowhere" here.'));
    expect(window.location.pathname).toBe("/dashboard/documents/d5");
    expect(jumps).toHaveLength(2);

    // Made since, as a dream makes its pages: the list is read again, and the page opens.
    made = [{ id: "d8", path: "dream/birchwood-pricing.md", title: "Pricing and billing" }];
    act(() => void views.at(-1)!.onOpenWikiLink!("birchwood-pricing", "current"));
    await waitFor(() => expect(window.location.pathname).toBe("/dashboard/documents/d8"));
    await waitFor(() => expect(views.at(-1)!.titleOf("birchwood-pricing")).toBe("Pricing and billing"));
    // And by the list the tree reads, with no click.
    made = [...made, { id: "d6", path: "dream/launch.md", title: "The launch" }];
    await act(async () => void (await refreshGet("/api/v1/docs?vault=v2")));
    await waitFor(() => expect(views.at(-1)!.titleOf("launch")).toBe("The launch"));
    expect(views.at(-1)!.titleOf("nowhere")).toBeNull();
    expect(said).toHaveLength(1);

    // A document's own path opens it though this vault does not list it, under its own title.
    act(() => void views.at(-1)!.onOpenWikiLink!("/dashboard/documents/d9", "new"));
    await waitFor(() => expect(window.location.pathname).toBe("/dashboard/documents/d9"));
    await findByText("Title of d9");
  });
});
