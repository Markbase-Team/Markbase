// @vitest-environment jsdom
import "./ui/setup";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InlineChanges, TimelineWithChanges, UnitChange } from "@markbase/shared/docs";
import { isBaseline, isNewToReader, sinceFor, useChangesBaseline, useInlineChanges } from "../src/ui/use-inline-changes";

// Which changes a reader sees marked, and since when: the baseline kept per
// device, the first visit's rule for what counts as new, and what the editor
// is handed to mark.

const claude = { name: "Jessie's Claude", agent: true };
const me = { name: "Jessie", agent: false };
const unit = (index: number, authors = [claude]): UnitChange => ({ index, kind: "changed", was: "a", authors, edits: 1, churn: false });
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const DAY = 24 * 60 * 60 * 1000;

function changes(over: Partial<InlineChanges> = {}): InlineChanges {
  return { mode: "inline", since: 1, from: null, latest: 4, created: { actor: claude, at: ago(DAY) }, units: [unit(1)], removed: [], total: 5, ...over };
}
const timeline = (c: InlineChanges): TimelineWithChanges => ({ events: [], last_check: null, changes_since: 0, changed_blocks: [], changes: c });

function both(docId: string, tl: TimelineWithChanges | null, viewer: string | null = "Jessie") {
  const baseline = useChangesBaseline(docId);
  return { baseline, view: useInlineChanges(docId, tl, viewer, baseline) };
}

// Node's own localStorage stands in front of jsdom's here, and has nothing behind it without a file: one in memory.
class MemoryStorage {
  private items = new Map<string, string>();
  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.items.set(key, value);
  }
  clear(): void {
    this.items.clear();
  }
}
const localStorage = new MemoryStorage();
Object.defineProperty(window, "localStorage", { value: localStorage, configurable: true });

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe("helpers", () => {
  it("reads a baseline choice", () => {
    expect(isBaseline("visit")).toBe(true);
    expect(isBaseline("check")).toBe(true);
    expect(isBaseline("off")).toBe(true);
    expect(isBaseline("other")).toBe(false);
    expect(isBaseline(null)).toBe(false);
  });

  it("asks from what the reader saw, or lets the server use the last check", () => {
    expect(sinceFor("visit", 3)).toBe(3);
    expect(sinceFor("off", 3)).toBe(3);
    expect(sinceFor("visit", null)).toBeUndefined();
    expect(sinceFor("check", 3)).toBe("check");
    expect(sinceFor("check", null)).toBe("check");
  });

  it("calls a document new only when someone else made it this week", () => {
    const now = Date.now();
    expect(isNewToReader(changes(), "Jessie", now)).toBe(true);
    expect(isNewToReader(changes({ created: { actor: me, at: ago(DAY) } }), "Jessie", now)).toBe(false);
    expect(isNewToReader(changes({ created: { actor: me, at: ago(DAY) } }), null, now)).toBe(true);
    expect(isNewToReader(changes({ created: { actor: claude, at: ago(8 * DAY) } }), "Jessie", now)).toBe(false);
    expect(isNewToReader(changes({ created: null }), "Jessie", now)).toBe(false);
  });
});

describe("useChangesBaseline", () => {
  it("starts from what is stored, keeps what is set, and follows the document", () => {
    localStorage.setItem("markbase:changes-baseline", "check");
    localStorage.setItem("markbase:changes-seen:d1", "3");
    localStorage.setItem("markbase:changes-seen:d2", "junk");
    const { result, rerender } = renderHook(({ id }) => useChangesBaseline(id), { initialProps: { id: "d1" } });
    expect(result.current).toMatchObject({ baseline: "check", seen: 3, since: "check" });
    act(() => result.current.setBaseline("visit"));
    expect(result.current).toMatchObject({ baseline: "visit", since: 3 });
    expect(localStorage.getItem("markbase:changes-baseline")).toBe("visit");
    rerender({ id: "d2" });
    expect(result.current).toMatchObject({ seen: null, since: undefined });
    act(() => result.current.setSeen(7));
    expect(result.current.since).toBe(7);
    expect(localStorage.getItem("markbase:changes-seen:d2")).toBe("7");
  });

  it("defaults to the last visit, and carries on when storage refuses", () => {
    localStorage.setItem("markbase:changes-baseline", "nonsense");
    expect(renderHook(() => useChangesBaseline("d1")).result.current.baseline).toBe("visit");
    vi.spyOn(localStorage, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new Error("full");
    });
    const { result } = renderHook(() => useChangesBaseline("d3"));
    expect(result.current).toMatchObject({ baseline: "visit", seen: null });
    act(() => result.current.setSeen(2));
    expect(result.current.seen).toBe(2);
  });
});

describe("useInlineChanges", () => {
  it("hands the editor the changes to mark, without the reader's own typing", () => {
    const c = changes({ units: [unit(1), unit(2, [me])] });
    const { result } = renderHook(() => both("d1", timeline(c)));
    expect(result.current.view.marks).toEqual({ units: [unit(1)], removed: [], history: expect.any(Function) });
    expect(result.current.view.changes?.units).toEqual([unit(1)]);
  });

  it("marks nothing before an answer, or when changes are off", () => {
    expect(renderHook(() => both("d1", null)).result.current.view).toMatchObject({ changes: null, marks: null });
    localStorage.setItem("markbase:changes-baseline", "off");
    expect(renderHook(() => both("d1", timeline(changes()))).result.current.view.marks).toBeNull();
  });

  it("shows a rewrite's marks only when asked, per document", () => {
    const { result, rerender } = renderHook(({ id }) => both(id, timeline(changes({ mode: "rewrite" }))), { initialProps: { id: "d1" } });
    expect(result.current.view.marks).toBeNull();
    act(() => result.current.view.setShowRewrite(true));
    expect(result.current.view.showRewrite).toBe(true);
    expect(result.current.view.marks).not.toBeNull();
    rerender({ id: "d2" });
    expect(result.current.view.showRewrite).toBe(false);
  });

  it("records what is seen, and asks from it, showing nothing until the answer from there comes", () => {
    const { result, rerender } = renderHook(({ tl }) => both("d1", tl), { initialProps: { tl: timeline(changes()) } });
    act(() => result.current.view.markSeen());
    expect(result.current.baseline.since).toBe(4);
    // The old answer, from version 1, is out of date now: no marks, no bar.
    expect(result.current.view.marks).toBeNull();
    expect(result.current.view.changes?.mode).toBe("none");
    // The answer from version 4 is shown as it is.
    rerender({ tl: timeline(changes({ since: 4, units: [unit(3)] })) });
    expect(result.current.view.marks).toEqual({ units: [unit(3)], removed: [], history: expect.any(Function) });
    // Nothing to record without a history.
    const empty = renderHook(() => both("d2", timeline(changes({ latest: null }))));
    act(() => empty.result.current.view.markSeen());
    expect(empty.result.current.baseline.seen).toBeNull();
    const none = renderHook(() => both("d3", null));
    act(() => none.result.current.view.markSeen());
    expect(none.result.current.baseline.seen).toBeNull();
  });

  it("on a first visit, records the reader's own or an old document as seen, and leaves a new one new", () => {
    // Every render of a document that is not news says nothing: no banner for a moment before it is recorded.
    const modes: (string | undefined)[] = [];
    const own = renderHook(() => {
      const out = both("d1", timeline(changes({ mode: "new", since: null, created: { actor: me, at: ago(DAY) } })));
      modes.push(out.view.changes?.mode);
      return out;
    });
    expect(own.result.current.baseline.seen).toBe(4);
    expect(modes.length).toBeGreaterThan(0);
    expect(modes.every((m) => m === "none")).toBe(true);
    const old = renderHook(() => both("d4", timeline(changes({ mode: "new", since: null, created: { actor: claude, at: ago(30 * DAY) } }))));
    expect(old.result.current.view.changes?.mode).toBe("none");
    expect(old.result.current.baseline.seen).toBe(4);
    const fresh = renderHook(() => both("d2", timeline(changes({ mode: "new", since: null }))));
    expect(fresh.result.current.baseline.seen).toBeNull();
    expect(fresh.result.current.view.changes?.mode).toBe("new");
    // No history to record, or a baseline already: nothing recorded.
    const blank = renderHook(() => both("d3", timeline(changes({ mode: "new", latest: null, created: { actor: me, at: ago(DAY) } }))));
    expect(blank.result.current.baseline.seen).toBeNull();
  });

  it("with Since last check and no check, has nothing to show", () => {
    localStorage.setItem("markbase:changes-baseline", "check");
    const { result } = renderHook(() => both("d1", timeline(changes({ mode: "new", since: null }))));
    expect(result.current.view.changes?.mode).toBe("none");
    expect(result.current.baseline.seen).toBeNull();
  });

  it("asks for a chip's history only when asked, from the baseline the marks are counted from", async () => {
    const touches = [{ version: 2, at: ago(DAY), actor: claude, text: "b" }];
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({ was: "a", history: touches })).mockResolvedValueOnce(new Response("{}", { status: 404 }));
    const { result } = renderHook(() => both("d1", timeline(changes({ since: 1 }))));
    expect(fetch).not.toHaveBeenCalled();
    const load = result.current.view.marks!.history!;
    await expect(load(1)).resolves.toEqual(touches);
    expect(String(fetch.mock.calls[0][0])).toContain("/api/v1/docs/d1/line-history?since=1&unit=1");
    await expect(load(9)).rejects.toThrow("HTTP 404");
    fetch.mockRestore();
  });
});
