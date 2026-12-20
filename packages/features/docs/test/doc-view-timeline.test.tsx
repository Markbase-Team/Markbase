// @vitest-environment jsdom
import "./ui/setup";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { forwardRef, useImperativeHandle } from "react";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import type { FlagView, TimelineWithChanges } from "@markbase/shared/docs";
import type { ChangeMarks } from "../src/ui/doc-inline-changes";

// The document view with its Timeline tab: it owns the timeline for the
// active document, hands the panel what it shows and the editor what it
// marks, offers the tab to a member and not to a guest, and reports when the
// panel lays over the document. The editor, the panels and the stores are
// stubs; what is under test is the wiring between them.

let timeline: { available: boolean; timeline: TimelineWithChanges | null; loading: boolean; confirm: () => Promise<void>; confirming: boolean; refresh: () => Promise<void>; error: string | null };
const useDocTimeline = vi.fn((_id: string, _enabled?: boolean, _since?: number) => timeline);
const usePanelOverlay = vi.fn();
const editorProps: Record<string, unknown>[] = [];
const timelineProps: Record<string, unknown>[] = [];
const flagsProps: Record<string, unknown>[] = [];
let flags: { available: boolean; flags: FlagView[] | null; loading: boolean; refresh: () => Promise<void>; dismiss: (id: string) => Promise<void>; dismissing: string | null; error: string | null };
const useDocFlags = vi.fn((_id: string, _enabled?: boolean) => flags);

vi.mock("../src/ui/use-doc-timeline", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/ui/use-doc-timeline")>()),
  useDocTimeline: (id: string, enabled?: boolean, since?: number) => useDocTimeline(id, enabled, since),
}));
const flagsChanged = vi.fn();
vi.mock("../src/ui/use-vault-flags", () => ({ flagsChanged: () => flagsChanged() }));
vi.mock("../src/ui/use-doc-flags", () => ({ useDocFlags: (id: string, enabled?: boolean) => useDocFlags(id, enabled) }));
vi.mock("../src/ui/doc-flags-panel", () => ({
  DocFlagsPanel: (props: Record<string, unknown>) => {
    flagsProps.push(props);
    return <div data-testid="flags-stub" />;
  },
}));
const compareProps: Record<string, unknown>[] = [];
vi.mock("../src/ui/flag-compare", () => ({
  FlagCompare: (props: Record<string, unknown>) => {
    compareProps.push(props);
    return <div data-testid="compare-stub" />;
  },
}));
vi.mock("../src/ui/use-panel-overlay", () => ({ usePanelOverlay: (ref: unknown, cb: unknown) => usePanelOverlay(ref, cb) }));
vi.mock("../src/ui/doc-timeline", () => ({
  DocTimeline: (props: Record<string, unknown>) => {
    timelineProps.push(props);
    return <div data-testid="timeline-stub" />;
  },
}));
const scrollToQuote = vi.fn((_quote: string) => true);
vi.mock("../src/ui/doc-editor", () => ({
  DocEditor: forwardRef(function DocEditorStub(props: Record<string, unknown>, ref) {
    editorProps.push(props);
    useImperativeHandle(ref, () => ({ scrollToQuote, search: () => ({ count: 0, index: 0 }), findNext: () => ({ count: 0, index: 0 }), findPrev: () => ({ count: 0, index: 0 }), clearSearch: () => {} }));
    return <div data-testid="editor-stub" />;
  }),
}));
const requestQuoteJump = vi.fn();
let quoteJump: { holds: (id: string) => boolean; jump: (id: string, quote: string) => boolean };
vi.mock("../src/ui/quote-jump", () => ({
  requestQuoteJump: (jump: { docId: string; quote: string }) => requestQuoteJump(jump),
  useQuoteJump: (holds: (id: string) => boolean, jump: (id: string, quote: string) => boolean) => {
    quoteJump = { holds, jump };
  },
}));
const askAgent = vi.fn();
vi.mock("../src/ui/agent-requests", () => ({ askAgent: (message: string) => askAgent(message), useAgentRequests: () => {} }));
vi.mock("../src/ui/doc-markdown-editor", () => ({ DocMarkdownEditor: () => null }));
vi.mock("../src/ui/comments-panel", () => ({ CommentsPanel: () => <div data-testid="comments-stub" /> }));
vi.mock("../src/ui/doc-analytics", () => ({ DocAnalytics: () => <div data-testid="analytics-stub" /> }));
vi.mock("../src/ui/agent-chat-dock", () => ({ AgentChatDock: () => null }));
const actionSetProps: Record<string, unknown>[] = [];
vi.mock("../src/ui/doc-action-set", () => ({
  DocActionSet: (props: Record<string, unknown>) => {
    actionSetProps.push(props);
    return null;
  },
  AgentMenu: () => null,
}));
vi.mock("../src/ui/local-fork-banner", () => ({ LocalForkBanner: () => null }));
vi.mock("../src/ui/version-preview", () => ({ VersionPreview: () => null }));
vi.mock("../src/ui/claude-mark", () => ({ ClaudeMark: () => null }));
vi.mock("../src/ui/use-cached-copy", () => ({ useCachedCopy: () => ({ kind: "live" }), CachedCopyBadge: () => null }));
// The timeline worked out from the versions alone, for a guest or a file with no server copy.
const LOCAL = { events: [], last_check: null, changes_since: 0, changed_blocks: [] };
const useDocVersions = vi.fn((_id: string, _enabled: boolean) => ({ versions: [], diffAt: () => null, docJsonAt: () => null, contentAt: () => null, restore: () => false, loading: false, timeline: LOCAL }));
vi.mock("../src/ui/use-doc-versions", () => ({ useDocVersions: (id: string, enabled: boolean) => useDocVersions(id, enabled) }));
vi.mock("../src/ui/doc-list-fetch", () => ({ invalidateDocLists: () => {} }));
vi.mock("../src/ui/doc-crdt-pool", () => ({ docCrdtPool: () => ({ join: () => null, release: () => {}, acquire: async () => ({}) }) }));
const PORTS: { links: { open: () => void }; agent: { ensureReady: () => Promise<{ ready: boolean }> } | null; crdt: null; localFile: null; vaults: null } = { links: { open: () => {} }, agent: null, crdt: null, localFile: null, vaults: null };
vi.mock("../src/ui/ports", () => ({ useDocsPorts: () => PORTS }));

const { DocView } = await import("../src/ui/doc-view");

let fetchSpy: MockInstance<typeof fetch>;
afterEach(() => fetchSpy.mockRestore());
/** What the view sent to the server: path and body, in order. */
const sent = () => fetchSpy.mock.calls.map(([url, init]) => ({ path: new URL(String(url), "http://x").pathname, method: init?.method, body: init?.body ? (JSON.parse(String(init.body)) as object) : null }));
type Review = (way: "accept" | "reject", ids: string[] | "all") => Promise<void>;
const editorView = () => (editorProps.at(-1)!.changes as { view: { marks: ChangeMarks | null; review: Review; tracking: boolean | null } }).view;

const CHANGED = { index: 2, kind: "changed" as const, was: "Roll back.", authors: [{ name: "Claude", agent: true }], edits: 1, churn: false };
const TL = (n: number, blocks: number[] = []): TimelineWithChanges => ({
  events: [],
  last_check: n ? { id: "c1", by: "human:u2", name: "Sam", at: "2026-11-22T12:10:00Z", version: 1 } : null,
  changes_since: n,
  changed_blocks: blocks,
  changes: { mode: blocks.length ? "inline" : "none", since: n ? 1 : null, from: { kind: "review" }, latest: 3, created: null, units: blocks.length ? [CHANGED] : [], removed: [], total: 4 },
  review: { tracking: true, base: "b1" },
});
const TAB = { id: "d1", title: "Runbook", doc_json: { type: "doc", content: [] }, version: 0, seedMarkdown: "" };

function draw(over: Partial<Parameters<typeof DocView>[0]> = {}) {
  const onPanelTabChange = vi.fn();
  const onPanelOverlayChange = vi.fn();
  render(<DocView docId="d1" capability="editor" tabDocs={[TAB]} panelOpen panelTab="timeline" onPanelTabChange={onPanelTabChange} onPanelOverlayChange={onPanelOverlayChange} {...over} />);
  return { onPanelTabChange, onPanelOverlayChange };
}

beforeEach(() => {
  // Whether the marks show is kept per device. Each test gets an empty store, the
  // same here and in CI (whose Node has a localStorage of its own), so one test's
  // Hide never hides the next one's marks.
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
    clear: () => kept.clear(),
    key: (i: number) => [...kept.keys()][i] ?? null,
    get length() {
      return kept.size;
    },
  });
  timeline = { available: true, timeline: TL(2, [2]), loading: false, confirm: vi.fn(async () => {}), confirming: false, refresh: vi.fn(async () => {}), error: null };
  fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ ok: true }));
  useDocTimeline.mockClear();
  usePanelOverlay.mockClear();
  editorProps.length = 0;
  timelineProps.length = 0;
  actionSetProps.length = 0;
  flagsProps.length = 0;
  compareProps.length = 0;
  flags = { available: true, flags: [], loading: false, refresh: vi.fn(async () => {}), dismiss: vi.fn(async () => {}), dismissing: null, error: null };
  useDocFlags.mockClear();
  PORTS.agent = null;
  scrollToQuote.mockClear();
  requestQuoteJump.mockClear();
  askAgent.mockClear();
});

describe("DocView and the timeline", () => {
  it("asks for the active document's timeline, shows it in the panel, and tells the editor what to mark", () => {
    const { onPanelOverlayChange } = draw();
    expect(useDocTimeline).toHaveBeenCalledWith("d1", true, undefined);
    expect(screen.getByTestId("timeline-stub")).not.toBeNull();
    expect(timelineProps.at(-1)).toMatchObject({ timeline: TL(2, [2]), loading: false, editable: true, confirming: false, error: null, tracking: true });
    (timelineProps.at(-1)!.onConfirm as () => void)();
    expect(timeline.confirm).toHaveBeenCalled();
    expect(editorView().marks).toEqual({ units: [CHANGED], removed: [], history: expect.any(Function), review: expect.any(Function) });
    expect(usePanelOverlay).toHaveBeenCalledWith(expect.objectContaining({ current: expect.anything() }), onPanelOverlayChange);
  });

  it("records a check when an editor accepts every revision, and not for one, nor for a reject", async () => {
    draw();
    await act(() => editorView().review("accept", ["u2"]));
    await act(() => editorView().review("reject", "all"));
    expect(timeline.confirm).not.toHaveBeenCalled();
    expect(flags.refresh).not.toHaveBeenCalled();
    await act(() => editorView().review("accept", "all"));
    expect(timeline.confirm).toHaveBeenCalledTimes(1);
    expect(flags.refresh).toHaveBeenCalledTimes(1);
    expect(flagsChanged).toHaveBeenCalled();
    expect(sent()).toEqual([
      { path: "/api/v1/docs/d1/revisions/accept", method: "POST", body: { ids: ["u2"], base: "b1" } },
      { path: "/api/v1/docs/d1/revisions/reject", method: "POST", body: { all: true, base: "b1" } },
      { path: "/api/v1/docs/d1/revisions/accept", method: "POST", body: { all: true, base: "b1" } },
    ]);
    // The timeline is asked for again after each.
    expect(timeline.refresh).toHaveBeenCalledTimes(3);
  });

  it("turns track changes on and off from the Timeline's switch", async () => {
    draw();
    await act(async () => (timelineProps.at(-1)!.onTracking as (on: boolean) => void)(false));
    await waitFor(() => expect(sent()).toEqual([{ path: "/api/v1/docs/d1/tracking", method: "PUT", body: { on: false } }]));
    await waitFor(() => expect(timeline.refresh).toHaveBeenCalled());
  });

  it("turns track changes on and off from the toolbar's switch", async () => {
    draw({ chromeInHeader: true, onOpenShare: () => {} });
    expect(actionSetProps.at(-1)!.tracking).toBe(true);
    await act(async () => (actionSetProps.at(-1)!.onTracking as (on: boolean) => void)(false));
    await waitFor(() => expect(sent()).toEqual([{ path: "/api/v1/docs/d1/tracking", method: "PUT", body: { on: false } }]));
  });

  it("marks no revisions and offers no switch to a viewer", () => {
    draw({ capability: "viewer", chromeInHeader: true, onOpenShare: () => {} });
    expect(editorProps.at(-1)!.changes).toBeNull();
    expect(timelineProps.at(-1)!.tracking).toBeNull();
    expect(actionSetProps.at(-1)!.tracking).toBeNull();
  });

  it("marks changes only in the active tab's editor when tabs are stacked", () => {
    draw({ tabDocs: [TAB, { ...TAB, id: "d2", title: "Other" }] });
    // Whichever is active (the scroll position picks it), it alone gets the marks.
    const last = (id: string) => editorProps.filter((p) => p.docId === id).at(-1)!.changes;
    expect([last("d1"), last("d2")].filter((c) => c !== null)).toHaveLength(1);
  });

  it("offers the Timeline tab in its own bar to a member, and opens it", () => {
    const { onPanelTabChange } = draw({ panelTab: "analytics" });
    expect(screen.getByTestId("analytics-stub")).not.toBeNull();
    expect(screen.queryByTestId("timeline-stub")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Timeline" }));
    expect(onPanelTabChange).toHaveBeenCalledWith("timeline");
    // No History tab: the Timeline is the history.
    expect(screen.getAllByRole("button").map((b) => b.getAttribute("aria-label")).filter((l) => ["Flags", "Timeline", "Analytics", "Comments", "History"].includes(l ?? ""))).toEqual(["Flags", "Timeline", "Analytics", "Comments"]);
  });

  it("gives a guest the Timeline worked out from the versions, with no checks, and marks nothing in the editor", () => {
    timeline = { ...timeline, timeline: null };
    draw({ shareToken: "tok", capability: "viewer", panelTab: "comments" });
    expect(useDocTimeline).toHaveBeenCalledWith("d1", false, undefined);
    expect(screen.getByRole("button", { name: "Timeline" })).not.toBeNull();
    // Not worked out while another tab is open.
    expect(useDocVersions).toHaveBeenLastCalledWith("d1", false);
    expect(useDocFlags).toHaveBeenCalledWith("d1", false);
    expect(screen.queryByRole("button", { name: "Flags" })).toBeNull();
    expect(screen.getByTestId("comments-stub")).not.toBeNull();
    expect(editorProps.at(-1)!.changes).toBeNull();
    draw({ shareToken: "tok", capability: "viewer", panelTab: "timeline" });
    expect(useDocVersions).toHaveBeenLastCalledWith("d1", true);
    expect(timelineProps.at(-1)).toMatchObject({ timeline: LOCAL, loading: false, checks: false, editable: false, tracking: null });
  });

  it("works the Timeline out here for a file with no server copy", () => {
    timeline = { ...timeline, available: false, timeline: null };
    draw({ panelTab: "timeline" });
    expect(timelineProps.at(-1)).toMatchObject({ timeline: LOCAL, checks: false });
  });

  it("hands the panel's Confirm only to an editor, and opens a version from a change's card", () => {
    draw({ capability: "viewer" });
    expect(timelineProps.at(-1)).toMatchObject({ editable: false, checks: true, timeline: TL(2, [2]), openVersion: null });
    expect(useDocVersions).toHaveBeenLastCalledWith("d1", false);
    act(() => (timelineProps.at(-1)!.onOpenVersion as (i: number | null) => void)(1));
    expect(timelineProps.at(-1)!.openVersion).toBe(1);
  });

  it("shows the active document's flags in the Flags tab, and asks for them again after a confirmation", async () => {
    flags = { ...flags, flags: [{ id: "f1", vault_id: "v1", kind: "unchecked", status: "open", how: "h", found_at: "2026-12-07T10:00:00Z", evidence: [] }], dismissing: "f1" };
    const { onPanelTabChange } = draw({ panelTab: "flags" });
    expect(useDocFlags).toHaveBeenCalledWith("d1", true);
    expect(screen.getByTestId("flags-stub")).not.toBeNull();
    expect(flagsProps.at(-1)).toMatchObject({ docId: "d1", flags: flags.flags, loading: false, editable: true, dismissing: "f1", error: null, confirming: false, timeline: TL(2, [2]) });

    (flagsProps.at(-1)!.onDismiss as (id: string) => void)("f1");
    expect(flags.dismiss).toHaveBeenCalledWith("f1");
    (flagsProps.at(-1)!.onConfirm as () => void)();
    await vi.waitFor(() => expect(flags.refresh).toHaveBeenCalled());
    await vi.waitFor(() => expect(flagsChanged).toHaveBeenCalled());
    expect(timeline.confirm).toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Flags" }));
    expect(onPanelTabChange).toHaveBeenCalledWith("flags");
  });

  it("shows what went wrong with a flag, or with the confirmation", () => {
    timeline = { ...timeline, error: "Couldn't confirm the document." };
    draw({ panelTab: "flags", capability: "viewer" });
    expect(flagsProps.at(-1)).toMatchObject({ error: "Couldn't confirm the document.", editable: false });
    flags = { ...flags, error: "Couldn't remove the flag." };
    draw({ panelTab: "flags" });
    expect(flagsProps.at(-1)!.error).toBe("Couldn't remove the flag.");
  });

  it("shows a pressed quote in the document: here, or in the document it is from once that is open", () => {
    const onOpenDoc = vi.fn();
    draw({ panelTab: "flags", onOpenDoc });
    const open = flagsProps.at(-1)!.onOpenQuote as (e: { doc_id: string | null; title: string; role: string; quote: string | null }) => void;

    open({ doc_id: "d1", title: "Runbook", role: "side", quote: "Restart the worker." });
    expect(onOpenDoc).not.toHaveBeenCalled();
    expect(requestQuoteJump).toHaveBeenLastCalledWith({ docId: "d1", quote: "Restart the worker." });

    open({ doc_id: "d2", title: "Pricing", role: "side", quote: "Pro is $29." });
    expect(onOpenDoc).toHaveBeenCalledWith("d2", "Pricing");
    expect(requestQuoteJump).toHaveBeenLastCalledWith({ docId: "d2", quote: "Pro is $29." });

    // Nothing to show for a deleted document, or a side with no quote.
    open({ doc_id: null, title: "", role: "side", quote: "q" });
    open({ doc_id: "d1", title: "Runbook", role: "subject", quote: null });
    expect(requestQuoteJump).toHaveBeenCalledTimes(2);

    // The view serves jumps for its own documents, through the editor's scroll and flash.
    expect(quoteJump.holds("d1")).toBe(true);
    expect(quoteJump.holds("d2")).toBe(false);
    expect(quoteJump.jump("d1", "Restart the worker.")).toBe(true);
    expect(scrollToQuote).toHaveBeenCalledWith("Restart the worker.");
    expect(quoteJump.jump("d9", "q")).toBe(false);
    // A quote's markdown is taken off: the editor looks for the words as they read.
    quoteJump.jump("d1", "Restart **the** `worker`.");
    expect(scrollToQuote).toHaveBeenLastCalledWith("Restart the worker.");
  });

  it("hands a flag to the agent: asked once it is signed in, and the chat opened", async () => {
    const FLAG: FlagView = { id: "f1", vault_id: "v1", kind: "conflict", status: "open", how: "Two prices.", found_at: "2026-12-07T10:00:00Z", evidence: [{ doc_id: "d1", title: "Runbook", role: "side", quote: "Pro is $29." }] };
    flags = { ...flags, flags: [FLAG] };

    // No vault, no agent to hand it to.
    draw({ panelTab: "flags" });
    expect(flagsProps.at(-1)!.onFix).toBeUndefined();

    // In a browser the chat opens and says it needs the desktop app; nothing is asked.
    const web = draw({ panelTab: "flags", vaultId: "v1" });
    (flagsProps.at(-1)!.onFix as (f: FlagView) => void)(FLAG);
    await vi.waitFor(() => expect(web.onPanelTabChange).toHaveBeenCalledWith("claude"));
    expect(askAgent).not.toHaveBeenCalled();

    // Not signed in: the host asks the person to connect, and nothing else happens.
    PORTS.agent = { ensureReady: vi.fn(async () => ({ ready: false })) };
    const signedOut = draw({ panelTab: "flags", vaultId: "v1" });
    (flagsProps.at(-1)!.onFix as (f: FlagView) => void)(FLAG);
    await vi.waitFor(() => expect(PORTS.agent!.ensureReady).toHaveBeenCalled());
    expect(signedOut.onPanelTabChange).not.toHaveBeenCalled();
    expect(askAgent).not.toHaveBeenCalled();

    PORTS.agent = { ensureReady: vi.fn(async () => ({ ready: true })) };
    const desktop = draw({ panelTab: "flags", vaultId: "v1" });
    (flagsProps.at(-1)!.onFix as (f: FlagView) => void)(FLAG);
    await vi.waitFor(() => expect(desktop.onPanelTabChange).toHaveBeenCalledWith("claude"));
    expect(askAgent).toHaveBeenCalledTimes(1);
    expect(askAgent.mock.calls[0][0]).toContain('- "Runbook" (the document I have open) says: "Pro is $29."');
  });
  it("draws the worst flag's other document beside this one while the Flags tab is open, and another when asked", () => {
    const side = (doc_id: string, quote: string) => ({ doc_id, title: doc_id, role: "side" as const, quote });
    const CONFLICT: FlagView = { id: "f1", vault_id: "v1", kind: "conflict", status: "open", how: "h", found_at: "2026-12-07T10:00:00Z", evidence: [side("d1", "Pro is $29."), side("d2", "Pro is $39.")] };
    const OUTDATED: FlagView = { ...CONFLICT, id: "f2", kind: "outdated", evidence: [side("d1", "Trials last 7 days."), side("d4", "Trials last 14 days.")] };
    flags = { ...flags, flags: [OUTDATED, CONFLICT] };
    const onOpenDoc = vi.fn();
    draw({ panelTab: "flags", onOpenDoc });

    expect(compareProps.at(-1)).toMatchObject({ flag: CONFLICT, docId: "d1", onOpenDoc });
    expect(flagsProps.at(-1)!.comparing).toBe("f1");
    // This document's side of it is brought into view.
    expect(requestQuoteJump).toHaveBeenLastCalledWith({ docId: "d1", quote: "Pro is $29." });
    // And kept marked in the editor, its markdown off.
    expect(editorProps.at(-1)!.passage).toBe("Pro is $29.");

    act(() => (flagsProps.at(-1)!.onCompare as (f: FlagView) => void)(OUTDATED));
    expect(compareProps.at(-1)!.flag).toBe(OUTDATED);
    expect(flagsProps.at(-1)!.comparing).toBe("f2");
    expect(requestQuoteJump).toHaveBeenLastCalledWith({ docId: "d1", quote: "Trials last 7 days." });

    // Closed, it stays closed until a card asks again.
    act(() => (compareProps.at(-1)!.onClose as () => void)());
    expect(screen.queryByTestId("compare-stub")).toBeNull();
    expect(flagsProps.at(-1)!.comparing).toBeNull();
    expect(editorProps.at(-1)!.passage).toBeNull();
    act(() => (flagsProps.at(-1)!.onCompare as (f: FlagView) => void)(CONFLICT));
    expect(compareProps.at(-1)!.flag).toBe(CONFLICT);
  });

  it("draws nothing beside the document on another tab, before the flags come, or with no flag naming another document", () => {
    const CONFLICT: FlagView = { id: "f1", vault_id: "v1", kind: "conflict", status: "open", how: "h", found_at: "2026-12-07T10:00:00Z", evidence: [{ doc_id: "d1", title: "Runbook", role: "side", quote: "a" }, { doc_id: "d2", title: "Pricing", role: "side", quote: "b" }] };
    flags = { ...flags, flags: [CONFLICT] };
    draw({ panelTab: "timeline" });
    flags = { ...flags, flags: null };
    draw({ panelTab: "flags" });
    flags = { ...flags, flags: [{ ...CONFLICT, kind: "unchecked", evidence: [{ doc_id: "d1", title: "Runbook", role: "subject", quote: null }] }] };
    draw({ panelTab: "flags" });
    expect(compareProps).toHaveLength(0);
    expect(requestQuoteJump).not.toHaveBeenCalled();
  });
});
