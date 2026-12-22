// @vitest-environment jsdom
import "./ui/setup";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Timeline } from "@markbase/shared/docs";

// The hooks that ask the server about a document and ask again when it
// changes: the timeline (with Confirm) and the status. The live document is
// mocked down to its tick; what is under test is what is asked, when, and
// what is shown.

let live: { tick: number; local: boolean; ydoc: null; join: "joined" };
let setLive: (next: Partial<typeof live>) => void = () => {};
vi.mock("../src/ui/use-live-doc", async () => {
  const React = await import("react");
  return {
    useLiveDoc: () => {
      const [state, set] = React.useState(live);
      setLive = (next) => set((s) => ({ ...s, ...next }));
      return state;
    },
  };
});
const fetchMock = vi.fn();
vi.mock("../src/ui/doc-client", () => ({ useDocFetch: () => fetchMock }));

const { useDocTimeline } = await import("../src/ui/use-doc-timeline");
const { useDocStatus } = await import("../src/ui/use-doc-status");

const TL = (n: number): Timeline => ({ events: [], last_check: null, changes_since: n, changed_blocks: [] });
const answer = (body: unknown, ok = true, status = ok ? 200 : 500) => ({ ok, status, json: async () => body });
const settle = () => act(async () => {});

beforeEach(() => {
  live = { tick: 0, local: false, ydoc: null, join: "joined" };
  fetchMock.mockReset();
});

describe("useDocTimeline", () => {
  it("asks for the changes since a version when given one", async () => {
    fetchMock.mockResolvedValueOnce(answer(TL(1)));
    renderHook(() => useDocTimeline("d1", true, 4));
    await settle();
    expect(fetchMock).toHaveBeenCalledWith("/api/v1/docs/d1/timeline?since=4", { cache: "no-store" });
    fetchMock.mockResolvedValueOnce(answer(TL(1)));
    renderHook(() => useDocTimeline("d1", true, "check"));
    await settle();
    expect(fetchMock).toHaveBeenCalledWith("/api/v1/docs/d1/timeline?since=check", { cache: "no-store" });
  });

  it("asks for the timeline, and again when the document changes", async () => {
    fetchMock.mockResolvedValueOnce(answer(TL(1))).mockResolvedValueOnce(answer(TL(2)));
    const { result } = renderHook(() => useDocTimeline("d1"));
    expect(result.current.loading).toBe(true);
    await settle();
    expect(result.current.timeline).toEqual(TL(1));
    expect(result.current.loading).toBe(false);
    expect(fetchMock).toHaveBeenCalledWith("/api/v1/docs/d1/timeline", { cache: "no-store" });
    act(() => setLive({ tick: 1 }));
    await settle();
    expect(result.current.timeline).toEqual(TL(2));
  });

  it("confirms, then shows the timeline as it is after", async () => {
    fetchMock.mockResolvedValueOnce(answer(TL(3))).mockResolvedValueOnce(answer({ verified: {} })).mockResolvedValueOnce(answer(TL(0)));
    const { result } = renderHook(() => useDocTimeline("d1"));
    await settle();
    await act(async () => {
      await result.current.confirm();
    });
    expect(fetchMock).toHaveBeenCalledWith("/api/v1/docs/d1/verify", { method: "POST" });
    expect(result.current.timeline).toEqual(TL(0));
    expect(result.current.confirming).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it("adds older edits a page at a time, before the ones listed, until there are none", async () => {
    const e = (id: string) => ({ id, kind: "doc.edited", source: "markbase", at: "2026-12-01T00:00:00Z", actor: { name: "Ada", agent: false }, fields: {}, link: { reason: "self" } }) as Timeline["events"][number];
    const first: Timeline = { ...TL(0), events: [e("v3")], older: 3 };
    fetchMock
      .mockResolvedValueOnce(answer(first))
      .mockResolvedValueOnce(answer({ events: [e("v2")], older: 2 }))
      .mockResolvedValueOnce(answer({ events: [e("v1")] }));
    const { result } = renderHook(() => useDocTimeline("d1"));
    await settle();
    await act(async () => {
      await result.current.loadOlder();
    });
    expect(fetchMock).toHaveBeenLastCalledWith("/api/v1/docs/d1/timeline?before=3");
    expect(result.current.timeline?.events.map((x) => x.id)).toEqual(["v2", "v3"]);
    expect(result.current.timeline?.older).toBe(2);
    await act(async () => {
      await result.current.loadOlder();
    });
    expect(fetchMock).toHaveBeenLastCalledWith("/api/v1/docs/d1/timeline?before=2");
    expect(result.current.timeline?.events.map((x) => x.id)).toEqual(["v1", "v2", "v3"]);
    expect(result.current.timeline?.older).toBeUndefined();
    // Nothing older: nothing asked.
    await act(async () => {
      await result.current.loadOlder();
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(result.current.loadingOlder).toBe(false);
  });

  it("says when older edits could not be loaded, and starts over on a new answer", async () => {
    const first: Timeline = { ...TL(0), older: 3 };
    fetchMock.mockResolvedValueOnce(answer(first)).mockResolvedValueOnce(answer(null, false)).mockRejectedValueOnce(new Error("offline"));
    const { result } = renderHook(() => useDocTimeline("d1"));
    await settle();
    await act(async () => {
      await result.current.loadOlder();
    });
    expect(result.current.error).toBe("Couldn't load older edits.");
    await act(async () => {
      await result.current.loadOlder();
    });
    expect(result.current.error).toBe("Couldn't reach Markbase to load older edits.");
    expect(result.current.timeline).toEqual(first);
    // A page loaded, then the document changes: the new answer stands alone.
    fetchMock.mockResolvedValueOnce(answer({ events: [], older: 1 })).mockResolvedValueOnce(answer(TL(5)));
    await act(async () => {
      await result.current.loadOlder();
    });
    expect(result.current.timeline?.older).toBe(1);
    act(() => setLive({ tick: 1 }));
    await settle();
    expect(result.current.timeline).toEqual(TL(5));
  });

  it("asks for nothing older before there is an answer", async () => {
    fetchMock.mockReturnValueOnce(new Promise(() => {}));
    const { result } = renderHook(() => useDocTimeline("d1"));
    await act(async () => {
      await result.current.loadOlder();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("asks for the timeline again when told to", async () => {
    fetchMock.mockResolvedValueOnce(answer(TL(3))).mockResolvedValueOnce(answer(TL(0)));
    const { result } = renderHook(() => useDocTimeline("d1"));
    await settle();
    expect(result.current.timeline).toEqual(TL(3));
    await act(async () => {
      await result.current.refresh();
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenLastCalledWith("/api/v1/docs/d1/timeline", { cache: "no-store" });
    expect(result.current.timeline).toEqual(TL(0));
  });

  it("says why a confirmation was refused, or that Markbase couldn't be reached", async () => {
    fetchMock.mockResolvedValueOnce(answer(TL(3))).mockResolvedValueOnce(answer({ error: "Sign in to confirm a document." }, false, 403));
    const { result } = renderHook(() => useDocTimeline("d1"));
    await settle();
    await act(async () => {
      await result.current.confirm();
    });
    expect(result.current.error).toBe("Sign in to confirm a document.");
    fetchMock.mockResolvedValueOnce({ ok: false, status: 500, json: async () => { throw new Error("no body"); } });
    await act(async () => {
      await result.current.confirm();
    });
    expect(result.current.error).toBe("Couldn't confirm the document.");
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    await act(async () => {
      await result.current.confirm();
    });
    expect(result.current.error).toBe("Couldn't reach Markbase to confirm the document.");
    expect(result.current.timeline).toEqual(TL(3));
  });

  it("keeps the last answer when the server fails or is away, and shows only the latest request's", async () => {
    fetchMock.mockResolvedValueOnce(answer(TL(1))).mockResolvedValueOnce(answer(null, false)).mockRejectedValueOnce(new Error("offline"));
    const { result } = renderHook(() => useDocTimeline("d1"));
    await settle();
    act(() => setLive({ tick: 1 }));
    await settle();
    act(() => setLive({ tick: 2 }));
    await settle();
    expect(result.current.timeline).toEqual(TL(1));

    let late: (v: unknown) => void = () => {};
    fetchMock.mockImplementationOnce(() => new Promise((r) => (late = r))).mockResolvedValueOnce(answer(TL(9)));
    act(() => setLive({ tick: 3 }));
    await settle();
    act(() => setLive({ tick: 4 }));
    await settle();
    expect(result.current.timeline).toEqual(TL(9));
    late(answer(TL(8)));
    await settle();
    expect(result.current.timeline).toEqual(TL(9));
  });

  it("asks nothing for a loose file, or when disabled, and forgets one document on the next", async () => {
    live = { ...live, local: true };
    const local = renderHook(() => useDocTimeline("local:f"));
    await settle();
    expect(local.result.current).toMatchObject({ available: false, timeline: null, loading: false });
    live = { ...live, local: false };
    const off = renderHook(() => useDocTimeline("d1", false));
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(off.result.current.loading).toBe(false);

    fetchMock.mockResolvedValue(answer(TL(1)));
    const { result, rerender } = renderHook(({ id }) => useDocTimeline(id), { initialProps: { id: "d1" } });
    await settle();
    expect(result.current.timeline).toEqual(TL(1));
    rerender({ id: "d2" });
    expect(result.current.timeline).toBeNull();
    // The next document's first ask fails: nothing of the one before shows.
    fetchMock.mockReset();
    fetchMock.mockRejectedValue(new Error("offline"));
    rerender({ id: "d3" });
    await settle();
    expect(result.current).toMatchObject({ timeline: null, loading: false });
  });
});

describe("useDocStatus", () => {
  const STATUS = { trust: "unverified", warnings: [] };

  it("asks for the status, again on a change, keeps the last answer through a failure, and only the latest", async () => {
    fetchMock.mockResolvedValueOnce(answer(STATUS)).mockResolvedValueOnce(answer(null, false)).mockRejectedValueOnce(new Error("offline"));
    const { result } = renderHook(() => useDocStatus("d1"));
    await settle();
    expect(result.current).toMatchObject({ available: true, status: STATUS });
    expect(fetchMock).toHaveBeenCalledWith("/api/v1/docs/d1/status", { cache: "no-store" });
    act(() => setLive({ tick: 1 }));
    await settle();
    act(() => setLive({ tick: 2 }));
    await settle();
    expect(result.current.status).toEqual(STATUS);
    let late: (v: unknown) => void = () => {};
    fetchMock.mockImplementationOnce(() => new Promise((r) => (late = r))).mockResolvedValueOnce(answer({ ...STATUS, trust: "human_confirmed" }));
    act(() => setLive({ tick: 3 }));
    await settle();
    act(() => setLive({ tick: 4 }));
    await settle();
    late(answer({ ...STATUS, trust: "agent_confirmed" }));
    await settle();
    expect(result.current.status).toEqual({ ...STATUS, trust: "human_confirmed" });
  });

  it("asks nothing for a loose file or when disabled, and forgets one document on the next", async () => {
    live = { ...live, local: true };
    const local = renderHook(() => useDocStatus("local:f"));
    await settle();
    expect(local.result.current).toEqual({ available: false, status: null });
    live = { ...live, local: false };
    renderHook(() => useDocStatus("d1", false));
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockResolvedValue(answer(STATUS));
    const { result, rerender } = renderHook(({ id }) => useDocStatus(id), { initialProps: { id: "d1" } });
    await settle();
    expect(result.current.status).toEqual(STATUS);
    rerender({ id: "d2" });
    expect(result.current.status).toBeNull();
  });
});
