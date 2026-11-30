// @vitest-environment jsdom
import "./ui/setup";
import { fireEvent, render, screen } from "@testing-library/react";
import { forwardRef } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Timeline } from "@markbase/shared/docs";

// The document view with its Timeline tab: it owns the timeline for the
// active document, hands the panel what it shows and the editor what it
// marks, offers the tab to a member and not to a guest, and reports when the
// panel lays over the document. The editor, the panels and the stores are
// stubs; what is under test is the wiring between them.

let timeline: { available: boolean; timeline: Timeline | null; loading: boolean; confirm: () => Promise<void>; confirming: boolean; error: string | null };
const useDocTimeline = vi.fn((_id: string, _enabled?: boolean) => timeline);
const usePanelOverlay = vi.fn();
const editorProps: Record<string, unknown>[] = [];
const timelineProps: Record<string, unknown>[] = [];

vi.mock("../src/ui/use-doc-timeline", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/ui/use-doc-timeline")>()),
  useDocTimeline: (id: string, enabled?: boolean) => useDocTimeline(id, enabled),
}));
vi.mock("../src/ui/use-panel-overlay", () => ({ usePanelOverlay: (ref: unknown, cb: unknown) => usePanelOverlay(ref, cb) }));
vi.mock("../src/ui/doc-timeline", () => ({
  DocTimeline: (props: Record<string, unknown>) => {
    timelineProps.push(props);
    return <div data-testid="timeline-stub" />;
  },
}));
vi.mock("../src/ui/doc-editor", () => ({
  DocEditor: forwardRef(function DocEditorStub(props: Record<string, unknown>) {
    editorProps.push(props);
    return <div data-testid="editor-stub" />;
  }),
}));
vi.mock("../src/ui/doc-markdown-editor", () => ({ DocMarkdownEditor: () => null }));
vi.mock("../src/ui/doc-history", () => ({ DocHistory: () => <div data-testid="history-stub" /> }));
vi.mock("../src/ui/comments-panel", () => ({ CommentsPanel: () => <div data-testid="comments-stub" /> }));
vi.mock("../src/ui/doc-analytics", () => ({ DocAnalytics: () => <div data-testid="analytics-stub" /> }));
vi.mock("../src/ui/agent-chat-dock", () => ({ AgentChatDock: () => null }));
vi.mock("../src/ui/doc-action-set", () => ({ DocActionSet: () => null, AgentMenu: () => null }));
vi.mock("../src/ui/local-fork-banner", () => ({ LocalForkBanner: () => null }));
vi.mock("../src/ui/version-preview", () => ({ VersionPreview: () => null }));
vi.mock("../src/ui/claude-mark", () => ({ ClaudeMark: () => null }));
vi.mock("../src/ui/use-cached-copy", () => ({ useCachedCopy: () => ({ kind: "live" }), CachedCopyBadge: () => null }));
vi.mock("../src/ui/use-doc-versions", () => ({ useDocVersions: () => ({ versions: [], diffAt: () => null, docJsonAt: () => null, contentAt: () => null, restore: () => false, loading: false }) }));
vi.mock("../src/ui/doc-list-fetch", () => ({ invalidateDocLists: () => {} }));
vi.mock("../src/ui/doc-crdt-pool", () => ({ docCrdtPool: () => ({ join: () => null, release: () => {}, acquire: async () => ({}) }) }));
const PORTS = { links: { open: () => {} }, agent: null, crdt: null, localFile: null, vaults: null };
vi.mock("../src/ui/ports", () => ({ useDocsPorts: () => PORTS }));

const { DocView } = await import("../src/ui/doc-view");

const TL = (n: number, blocks: number[] = []): Timeline => ({ events: [], last_check: n ? { id: "c1", by: "human:u2", name: "Sam", at: "2026-11-22T12:10:00Z", version: 1 } : null, changes_since: n, changed_blocks: blocks });
const TAB = { id: "d1", title: "Runbook", doc_json: { type: "doc", content: [] }, version: 0, seedMarkdown: "" };

function draw(over: Partial<Parameters<typeof DocView>[0]> = {}) {
  const onPanelTabChange = vi.fn();
  const onPanelOverlayChange = vi.fn();
  render(<DocView docId="d1" capability="editor" tabDocs={[TAB]} panelOpen panelTab="timeline" onPanelTabChange={onPanelTabChange} onPanelOverlayChange={onPanelOverlayChange} {...over} />);
  return { onPanelTabChange, onPanelOverlayChange };
}

beforeEach(() => {
  timeline = { available: true, timeline: TL(2, [2]), loading: false, confirm: vi.fn(async () => {}), confirming: false, error: null };
  useDocTimeline.mockClear();
  usePanelOverlay.mockClear();
  editorProps.length = 0;
  timelineProps.length = 0;
});

describe("DocView and the timeline", () => {
  it("asks for the active document's timeline, shows it in the panel, and tells the editor what to mark", () => {
    const { onPanelOverlayChange } = draw();
    expect(useDocTimeline).toHaveBeenCalledWith("d1", true);
    expect(screen.getByTestId("timeline-stub")).not.toBeNull();
    expect(timelineProps.at(-1)).toMatchObject({ timeline: TL(2, [2]), loading: false, editable: true, confirming: false, error: null });
    (timelineProps.at(-1)!.onConfirm as () => void)();
    expect(timeline.confirm).toHaveBeenCalled();
    expect(editorProps.at(-1)!.changedSince).toEqual({ blocks: [2], name: "Sam" });
    expect(usePanelOverlay).toHaveBeenCalledWith(expect.objectContaining({ current: expect.anything() }), onPanelOverlayChange);
  });

  it("offers the Timeline tab in its own bar to a member, and opens it", () => {
    const { onPanelTabChange } = draw({ panelTab: "analytics" });
    expect(screen.getByTestId("analytics-stub")).not.toBeNull();
    expect(screen.queryByTestId("timeline-stub")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Timeline" }));
    expect(onPanelTabChange).toHaveBeenCalledWith("timeline");
    expect(screen.getAllByRole("button").map((b) => b.getAttribute("aria-label")).filter((l) => ["Timeline", "Analytics", "Comments", "History"].includes(l ?? ""))).toEqual(["Timeline", "Analytics", "Comments", "History"]);
  });

  it("gives a guest no timeline and no Timeline tab, and marks nothing in the editor", () => {
    timeline = { ...timeline, timeline: null };
    draw({ shareToken: "tok", capability: "viewer", panelTab: "comments" });
    expect(useDocTimeline).toHaveBeenCalledWith("d1", false);
    expect(screen.queryByRole("button", { name: "Timeline" })).toBeNull();
    expect(screen.getByTestId("comments-stub")).not.toBeNull();
    expect(editorProps.at(-1)!.changedSince).toBeNull();
  });

  it("hands the panel's Confirm only to an editor, and the history tab its panel", () => {
    draw({ capability: "viewer", panelTab: "history" });
    expect(screen.getByTestId("history-stub")).not.toBeNull();
    draw({ capability: "viewer" });
    expect(timelineProps.at(-1)!.editable).toBe(false);
  });
});
