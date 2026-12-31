// @vitest-environment jsdom
import "./setup";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { forwardRef } from "react";
import { PromptProvider } from "@markbase/ui/prompt-dialog";
import { invalidateCache } from "@markbase/ui/app-cache";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { browserDocsPorts } from "../../src/ui/ports";
import type { Json } from "../../src/ui/local-store";
import { LiveNavigation } from "./fakes";

// What a tab is called when the vault's list has no name for its document: the
// real shell, store and document view, with the editor, storage and API faked.

vi.mock("../../src/funnels", () => ({ docsFunnel: { track: () => {} } }));
type EditorProps = { docId: string; onTitleChange?: (title: string, source: "heading" | "frontmatter") => void };
const editors = new Map<string, EditorProps>();
vi.mock("../../src/ui/doc-editor", () => ({
  DocEditor: forwardRef(function DocEditorStub(props: EditorProps, _ref) {
    editors.set(props.docId, props);
    return <p>editor of {props.docId}</p>;
  }),
}));
vi.mock("../../src/ui/doc-crdt-pool", async (real) => ({
  ...(await real<typeof import("../../src/ui/doc-crdt-pool")>()),
  docCrdtPool: () => ({ join: () => null, release: () => {}, acquire: async () => ({}), prefetch: () => {} }),
}));
const storedJson = new Map<string, Json>();
vi.mock("../../src/ui/local-store", async (real) => ({
  ...(await real<typeof import("../../src/ui/local-store")>()),
  // The sidebar is closed, so only the shell reads the list.
  readLocal: (k: string) => (k.includes("sidebar") ? "0" : null),
  writeLocal: () => {},
  readLocalJson: (k: string) => storedJson.get(k) ?? null,
  writeLocalJson: (k: string, v: Json) => storedJson.set(k, v),
}));

/** Every document's title on the server; the vault lists only the ones in `listed`. */
let titles: Record<string, string>;
let listed: string[];
let renameStatus: number;

const { DocsShell } = await import("../../src/ui/docs-shell");

beforeEach(() => {
  editors.clear();
  storedJson.clear();
  invalidateCache();
  renameStatus = 200;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(input, "http://localhost");
      const id = /^\/api\/v1\/docs\/([^/]+)$/.exec(url.pathname)?.[1];
      if (id && init?.method === "PATCH") {
        if (renameStatus === 200) titles[id] = (JSON.parse(String(init.body)) as { title: string }).title;
        return Response.json({}, { status: renameStatus });
      }
      return Response.json(
        id
          ? { doc: { id, title: titles[id], doc_json: { type: "doc", content: [] }, version: 1, content: "" }, capability: "editor", tabs: [{ id, position: 0 }] }
          : url.pathname === "/api/v1/docs"
            ? { docs: url.searchParams.get("vault") === "v2" ? listed.map((d) => ({ id: d, path: `${d}.md`, title: titles[d] })) : [] }
            : url.pathname === "/api/v1/vaults"
              ? { vaults: [{ id: "v2", name: "Personal" }] }
              : url.pathname === "/api/v1/me/profile"
                ? { connect_modal_seen: true }
                : { docs: [], tabs: [], items: [] }
      );
    })
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function open(id: string) {
  window.history.replaceState(null, "", `/dashboard/documents/${id}?vault=v2`);
  render(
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
}
const tab = (title: string) => screen.findByRole("button", { name: `Close ${title}` }, { timeout: 4000 });

describe("a tab's title", () => {
  it("comes from the document when the vault does not list it, on screen or behind", async () => {
    titles = { shared1: "Launch post", shared2: "Launch replies", own: "Plan" };
    listed = ["own"];
    // A tab saved as "Untitled" by a version that never learned its name.
    storedJson.set("mb:tabs:v2:v2", {
      v: 2,
      tabs: [{ tabId: "t0", history: [{ docId: "shared2", title: "Untitled" }], index: 0, pinned: false }],
      activeTabId: "t0",
      closed: [],
    });
    open("shared1");
    await tab("Launch post");
    await tab("Launch replies");
    expect(screen.queryByRole("button", { name: "Close Untitled" })).toBeNull();
  });

  it.each([["in the vault", ["new1"]], ["not in the vault's list", []]])("follows the heading typed into an untitled document %s", async (_where, inList) => {
    // Loaded documents are kept for the life of the page, so each case has its own.
    const id = inList[0] ?? "new2";
    titles = { [id]: "Untitled" };
    listed = inList;
    open(id);
    await tab("Untitled");
    await screen.findByText(`editor of ${id}`);
    act(() => editors.get(id)!.onTitleChange!("Pricing notes", "heading"));
    await tab("Pricing notes");
  });

  it("stays as it was when the rename is refused", async () => {
    titles = { new3: "Untitled" };
    listed = ["new3"];
    renameStatus = 403;
    open("new3");
    await screen.findByText("editor of new3");
    act(() => editors.get("new3")!.onTitleChange!("Pricing notes", "heading"));
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([, init]) => init?.method === "PATCH")).toBe(true), { timeout: 4000 });
    await tab("Untitled");
  });
});
