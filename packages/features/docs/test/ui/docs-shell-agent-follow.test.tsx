// @vitest-environment jsdom
import "./setup";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PromptProvider } from "@markbase/ui/prompt-dialog";
import { invalidateCache } from "@markbase/ui/app-cache";
import type { StreamChunk } from "@markbase/agent";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { browserDocsPorts, type AgentPort } from "../../src/ui/ports";
import { resetAgentFollow } from "../../src/ui/agent-follow";
import { resetAgentTabs } from "../../src/ui/agent-tabs";
import type { Json } from "../../src/ui/local-store";
import { fakeVaultsPort, LiveNavigation } from "./fakes";

// The document panel while an agent edits: the real shell, workspace and agent
// panel, with a stand-in for the document, and the agent, storage and API faked.

vi.mock("../../src/funnels", () => ({ docsFunnel: { track: () => {} } }));
vi.mock("../../src/ui/doc-view", () => ({ DocView: ({ docId }: { docId: string }) => <textarea aria-label={`text of ${docId}`} /> }));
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

const titles: Record<string, string> = { d1: "Mine", d2: "Also mine", d3: "Launch", d4: "Budget" };
let listed: string[];
let say: (...chunks: StreamChunk[]) => Promise<void>;
let docsChanged: () => void;

beforeEach(async () => {
  listed = Object.keys(titles);
  storedJson.clear();
  invalidateCache();
  resetAgentFollow();
  resetAgentTabs();
  Element.prototype.scrollTo ??= () => {};
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    const url = new URL(input, "http://localhost");
    const id = /^\/api\/v1\/docs\/(d\d)$/.exec(url.pathname)?.[1];
    return Response.json(
      id
        ? { doc: { id, vault_id: "v2", title: titles[id] ?? "New", doc_json: { type: "doc", content: [] }, version: 1, content: "" }, capability: "editor", tabs: [{ id, position: 0 }] }
        : url.pathname === "/api/v1/docs" && url.searchParams.get("vault") === "v2"
          ? { docs: listed.map((d) => ({ id: d, path: `${titles[d] ?? "New"}.md`, title: titles[d] ?? "New" })) }
          : url.pathname === "/api/v1/vaults"
            ? { vaults: [{ id: "v2", name: "Personal" }] }
            : url.pathname === "/api/v1/me/profile"
              ? { connect_modal_seen: true }
              : { docs: [], tabs: [], items: [] }
    );
  }));
  storedJson.set("mb:tabs:v2:v2", {
    v: 2,
    tabs: ["d1", "d2"].map((d) => ({ tabId: d, history: [{ docId: d, title: titles[d] }], index: 0, pinned: false })),
    activeTabId: "d1",
    closed: [],
  });
  window.history.replaceState(null, "", "/dashboard/documents/d1?vault=v2");
  let hear: (c: StreamChunk) => void = () => {};
  say = (...chunks) => act(async () => chunks.forEach((c) => hear(c)));
  const agent = {
    signIn: { status: async () => ({ loggedIn: true }), onEvent: () => () => {} },
    chat: { start: async () => ({ ok: true }), cancel() {}, close() {}, onChunk: (_: string, cb: typeof hear) => ((hear = cb), () => {}), onEnd: () => () => {} },
    sessions: { list: async () => [], get: async () => null, save: async () => {}, transcript: async () => null },
  } as unknown as AgentPort;
  const vaults = fakeVaultsPort({
    mounted: async () => [{ vaultId: "v2", dir: "/Users/me/Vault" }],
    onDocsChanged: (cb) => ((docsChanged = () => cb({ vaultId: "v2" } as Parameters<typeof cb>[0])), () => {}),
  });
  render(
    <LiveNavigation>
      <PromptProvider>
        <DocsShell
          userId="u1"
          userName="Ada"
          routing={{ docUrl: (d, vault) => `/dashboard/documents${d ? `/${d}` : ""}${vault ? `?vault=${vault}` : ""}`, idFromPath: (path) => path.split("/")[3] ?? null }}
          ports={{ ...browserDocsPorts, agent, vaults }}
        >
          <div />
        </DocsShell>
      </PromptProvider>
    </LiveNavigation>
  );
  await screen.findByLabelText("text of d1", {}, { timeout: 4000 });
  fireEvent.click(await screen.findByRole("button", { name: "Open in agent" }));
  await screen.findByPlaceholderText(/Message/, {}, { timeout: 8000 });
}, 20_000);
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** The documents the tabs show, the one on screen with a star. */
const tabs = () => {
  const s = storedJson.get("mb:tabs:v2:v2") as { activeTabId: string; tabs: { tabId: string; index: number; history: { docId: string }[] }[] };
  return s.tabs.map((t) => `${t.history[t.index].docId}${t.tabId === s.activeTabId ? "*" : ""}`);
};
let step = 0;
const edit = (file: string, name = "Edit"): StreamChunk => ({ type: "tool_use", id: `s${++step}`, name, input: { file_path: `/Users/me/Vault/${file}` } });

it("opens what the agent edits in one tab of its own, and leaves the others alone", async () => {
  await say(edit("Launch.md"));
  await waitFor(() => expect(tabs()).toEqual(["d1", "d3*", "d2"]));
  expect(await screen.findByLabelText("text of d3")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Launch (follows the agent)" })).toBeTruthy();
  await say(edit("Budget.md"));
  await waitFor(() => expect(tabs()).toEqual(["d1", "d4*", "d2"]));
  // One that is open already is gone to, where it is.
  await say(edit("Also mine.md"));
  await waitFor(() => expect(tabs()).toEqual(["d1", "d4", "d2*"]));
  // Reading moves nothing.
  await say(edit("Launch.md", "Read"));
  expect(tabs()).toEqual(["d1", "d4", "d2*"]);
});

it("does not bring back someone who left while the agent goes on in the same document", async () => {
  await say(edit("Launch.md"));
  await waitFor(() => expect(tabs()).toEqual(["d1", "d3*", "d2"]));
  fireEvent.click(screen.getByRole("button", { name: "Close Mine" }).previousElementSibling!);
  await say(edit("Launch.md"));
  expect(tabs()).toEqual(["d1*", "d3", "d2"]);
});

it("stays on a document they are typing in, and the tab waits beside it", async () => {
  fireEvent.keyDown(screen.getByLabelText("text of d1"), { key: "a" });
  await say(edit("Launch.md"));
  await waitFor(() => expect(tabs()).toEqual(["d1*", "d3", "d2"]));
  const later = Date.now() + 11_000;
  vi.spyOn(Date, "now").mockReturnValue(later);
  // The list read again is not an edit.
  await act(async () => docsChanged());
  expect(tabs()).toEqual(["d1*", "d3", "d2"]);
  await say(edit("Launch.md"));
  await waitFor(() => expect(tabs()).toEqual(["d1", "d3*", "d2"]));
  vi.restoreAllMocks();
});

it("opens a new file once it has become a document", async () => {
  const made = edit("New.md", "Write");
  await say(made, { type: "tool_result", id: `s${step}`, content: "" });
  expect(tabs()).toEqual(["d1*", "d2"]);
  listed = [...listed, "d5"];
  await act(async () => docsChanged());
  await waitFor(() => expect(tabs()).toEqual(["d1", "d5*", "d2"]));
});
