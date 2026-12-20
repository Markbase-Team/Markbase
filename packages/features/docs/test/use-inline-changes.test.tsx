// @vitest-environment jsdom
import "./ui/setup";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InlineChanges, TimelineWithChanges, UnitChange } from "@markbase/shared/docs";

// The revisions (track changes) the editor marks and the bar acts on: what is
// handed to the editor, whether the marks show (kept per device), and what
// Accept, Reject and the tracking switch send, followed each time by the
// timeline again.

const fetchMock = vi.fn();
vi.mock("../src/ui/doc-client", () => ({ useDocFetch: () => fetchMock }));

const { useInlineChanges } = await import("../src/ui/use-inline-changes");

const claude = { name: "Jessie's Claude", agent: true };
const me = { name: "Jessie", agent: false };
const unit = (index: number, authors = [claude]): UnitChange => ({ index, kind: "changed", was: "a", authors, edits: 1, churn: false });

function changes(over: Partial<InlineChanges> = {}): InlineChanges {
  return { mode: "inline", since: 1, from: { kind: "review" }, latest: 4, created: null, units: [unit(1)], removed: [], total: 5, ...over };
}
const REVIEW = { tracking: true, base: "b1" };
const timeline = (c: InlineChanges, review: TimelineWithChanges["review"] | null = REVIEW): TimelineWithChanges => ({
  events: [],
  last_check: null,
  changes_since: 0,
  changed_blocks: [],
  changes: c,
  ...(review ? { review } : {}),
});
const answer = (body: object, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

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

let refresh = vi.fn(async (): Promise<void> => {});

function hook(tl: TimelineWithChanges | null, viewer: string | null = "Jessie", docId = "d1") {
  return renderHook(({ id, t }) => useInlineChanges(id, t, viewer, refresh), { initialProps: { id: docId, t: tl } });
}

beforeEach(() => {
  localStorage.clear();
  fetchMock.mockReset();
  refresh = vi.fn(async (): Promise<void> => {});
});
afterEach(() => vi.restoreAllMocks());

describe("useInlineChanges: the marks", () => {
  it("hands the editor every revision, the reader's own too, with Accept and Reject", () => {
    const c = changes({ units: [unit(1), unit(2, [me])] });
    const { result } = hook(timeline(c));
    expect(result.current.marks).toEqual({ units: [unit(1), unit(2, [me])], removed: [], history: expect.any(Function), review: result.current.review });
    expect(result.current.changes?.units).toHaveLength(2);
    expect(result.current.tracking).toBe(true);
    expect(result.current).toMatchObject({ shown: true, busy: false, error: null });
  });

  it("names the reader's own check 'you'", () => {
    const { result } = hook(timeline(changes({ from: { kind: "check", name: "Jessie" } })));
    expect(result.current.changes?.from).toEqual({ kind: "check", name: "you" });
  });

  it("marks without Accept and Reject when the answer has no review (not an editor)", () => {
    const { result } = hook(timeline(changes(), null));
    expect(result.current.marks).toEqual({ units: [unit(1)], removed: [], history: expect.any(Function) });
    expect(result.current.marks).not.toHaveProperty("review");
    expect(result.current.tracking).toBeNull();
  });

  it("marks nothing before an answer, nor for nothing to mark", () => {
    expect(hook(null).result.current).toMatchObject({ changes: null, marks: null, tracking: null });
    expect(hook(timeline(changes({ mode: "none", units: [] }))).result.current.marks).toBeNull();
  });

  it("hides and shows the marks, kept per device, and hiding accepts nothing", () => {
    const { result } = hook(timeline(changes()));
    act(() => result.current.setShown(false));
    expect(result.current.shown).toBe(false);
    expect(result.current.marks).toBeNull();
    expect(localStorage.getItem("markbase:changes-shown")).toBe("off");
    expect(fetchMock).not.toHaveBeenCalled();
    // A new view starts hidden.
    expect(hook(timeline(changes())).result.current.marks).toBeNull();
    act(() => result.current.setShown(true));
    expect(result.current.marks).not.toBeNull();
    expect(localStorage.getItem("markbase:changes-shown")).toBe("on");
  });

  it("carries on when storage refuses", () => {
    vi.spyOn(localStorage, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new Error("full");
    });
    const { result } = hook(timeline(changes()));
    expect(result.current.shown).toBe(true);
    act(() => result.current.setShown(false));
    expect(result.current.shown).toBe(false);
  });

  it("shows a rewrite's marks only when asked, per document", () => {
    const { result, rerender } = hook(timeline(changes({ mode: "rewrite" })));
    expect(result.current.marks).toBeNull();
    act(() => result.current.setShowRewrite(true));
    expect(result.current.showRewrite).toBe(true);
    expect(result.current.marks).not.toBeNull();
    rerender({ id: "d2", t: timeline(changes({ mode: "rewrite" })) });
    expect(result.current.showRewrite).toBe(false);
    expect(result.current.marks).toBeNull();
  });
});

describe("useInlineChanges: accept, reject and tracking", () => {
  const sent = (n = 0) => {
    const [path, init] = fetchMock.mock.calls[n] as [string, RequestInit];
    return { path, method: init.method, body: JSON.parse(String(init.body)) as object, headers: init.headers };
  };

  it("accepts and rejects one or all, against the text it was shown, then asks for the timeline again", async () => {
    fetchMock.mockResolvedValue(answer({ ok: true }));
    const { result } = hook(timeline(changes()));
    await act(() => result.current.review("accept", ["u1", "r2"]));
    expect(sent(0)).toEqual({ path: "/api/v1/docs/d1/revisions/accept", method: "POST", body: { ids: ["u1", "r2"], base: "b1" }, headers: { "content-type": "application/json" } });
    expect(refresh).toHaveBeenCalledTimes(1);
    await act(() => result.current.review("reject", "all"));
    expect(sent(1)).toMatchObject({ path: "/api/v1/docs/d1/revisions/reject", method: "POST", body: { all: true, base: "b1" } });
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(result.current).toMatchObject({ busy: false, error: null });
  });

  it("sends the base the text has now, from a review function handed out before it changed", async () => {
    fetchMock.mockResolvedValue(answer({ ok: true }));
    const { result, rerender } = hook(timeline(changes()));
    // A mark's button keeps the function it was drawn with.
    const kept = result.current.marks!.review!;
    rerender({ id: "d1", t: timeline(changes(), { tracking: true, base: "b2" }) });
    expect(result.current.marks!.review).toBe(kept);
    await act(() => kept("accept", ["u1"]));
    expect(sent(0)).toMatchObject({ body: { ids: ["u1"], base: "b2" } });
  });

  it("is busy while one is on its way", async () => {
    let done: (v: ReturnType<typeof answer>) => void = () => {};
    fetchMock.mockImplementationOnce(() => new Promise((r) => (done = r)));
    const { result } = hook(timeline(changes()));
    let pending: Promise<void> = Promise.resolve();
    act(() => {
      pending = result.current.review("accept", "all");
    });
    expect(result.current.busy).toBe(true);
    await act(async () => {
      done(answer({}));
      await pending;
    });
    expect(result.current.busy).toBe(false);
  });

  it("sends nothing without the text the ids are good for", async () => {
    const { result } = hook(timeline(changes(), null));
    await act(() => result.current.review("accept", "all"));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("says the text changed on a 409, and shows it as it is now", async () => {
    fetchMock.mockResolvedValueOnce(answer({ error: "stale" }, 409));
    const { result } = hook(timeline(changes()));
    await act(() => result.current.review("accept", ["u1"]));
    expect(result.current.error).toBe("The text changed while you looked. Here it is now.");
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("says what the server said went wrong, or a sentence of its own, and clears it on the next", async () => {
    fetchMock.mockResolvedValueOnce(answer({ error: "Only an editor can accept." }, 403));
    const { result } = hook(timeline(changes()));
    await act(() => result.current.review("accept", ["u1"]));
    expect(result.current.error).toBe("Only an editor can accept.");
    fetchMock.mockResolvedValueOnce({ ok: false, status: 500, json: async () => { throw new Error("no body"); } });
    await act(() => result.current.review("accept", ["u1"]));
    expect(result.current.error).toBe("Couldn't accept it.");
    fetchMock.mockResolvedValueOnce(answer({}, 500));
    await act(() => result.current.review("reject", ["u1"]));
    expect(result.current.error).toBe("Couldn't reject it.");
    fetchMock.mockResolvedValueOnce(answer({}));
    await act(() => result.current.review("reject", ["u1"]));
    expect(result.current.error).toBeNull();
    expect(refresh).toHaveBeenCalledTimes(4);
  });

  it("says Markbase could not be reached, and still asks for the timeline again", async () => {
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    const { result } = hook(timeline(changes()));
    await act(() => result.current.review("reject", "all"));
    expect(result.current).toMatchObject({ error: "Couldn't reach Markbase. Try again.", busy: false });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("turns track changes on and off", async () => {
    fetchMock.mockResolvedValueOnce(answer({ tracking: false })).mockResolvedValueOnce(answer({}, 500));
    const { result } = hook(timeline(changes()));
    await act(() => result.current.setTracking(false));
    expect(sent(0)).toEqual({ path: "/api/v1/docs/d1/tracking", method: "PUT", body: { on: false }, headers: { "content-type": "application/json" } });
    expect(refresh).toHaveBeenCalledTimes(1);
    await act(() => result.current.setTracking(true));
    expect(sent(1).body).toEqual({ on: true });
    expect(result.current.error).toBe("Couldn't change track changes.");
  });
});

describe("useInlineChanges: a chip's history", () => {
  const touches = [{ version: 2, at: "2026-12-01T00:00:00Z", actor: claude, text: "b" }];

  it("asks for a revision's history only when asked", async () => {
    fetchMock.mockResolvedValueOnce(answer({ was: "a", history: touches })).mockResolvedValueOnce(answer({}, 404));
    const { result } = hook(timeline(changes()));
    expect(fetchMock).not.toHaveBeenCalled();
    const load = result.current.marks!.history!;
    await expect(load(1)).resolves.toEqual(touches);
    expect(fetchMock).toHaveBeenCalledWith("/api/v1/docs/d1/line-history?unit=1", { cache: "no-store" });
    await expect(load(9)).rejects.toThrow("HTTP 404");
  });

  it("asks from the version the changes are counted from when they are not revisions", async () => {
    fetchMock.mockResolvedValue(answer({ history: touches }));
    const { result } = hook(timeline(changes({ from: { kind: "visit" }, since: 3 })));
    await result.current.marks!.history!(2);
    expect(fetchMock).toHaveBeenCalledWith("/api/v1/docs/d1/line-history?since=3&unit=2", { cache: "no-store" });
    const none = hook(timeline(changes({ from: null, since: null })));
    await none.result.current.marks!.history!(0);
    expect(fetchMock).toHaveBeenLastCalledWith("/api/v1/docs/d1/line-history?unit=0", { cache: "no-store" });
  });
});
