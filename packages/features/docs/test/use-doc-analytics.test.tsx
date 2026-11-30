// @vitest-environment jsdom
import "./ui/setup";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as Y from "yjs";
import { addAgentReads, createDoc, docAnalytics } from "@markbase/shared/docs";

// The analytics hook: the server's answer when it can be reached, the open
// document's own tally when it can't or when the document is a loose file.

let live: { tick: number; local: boolean; ydoc: Y.Doc | null; join: "pending" | "joined" | "unavailable" };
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

const { useDocAnalytics } = await import("../src/ui/use-doc-analytics");

const REPORT = { reads: [{ agent: "claude", owner: "Jessie", count: 2, lastAt: 1, text: "Jessie's Claude" }], credit: null };
const answer = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => body });
const settle = () => act(async () => {});

beforeEach(() => {
  live = { tick: 0, local: false, ydoc: null, join: "pending" };
  fetchMock.mockReset();
});

describe("useDocAnalytics", () => {
  it("shows the server's answer, and asks again when the document changes", async () => {
    fetchMock.mockResolvedValueOnce(answer(REPORT)).mockResolvedValueOnce(answer({ ...REPORT, reads: [] }));
    const { result } = renderHook(() => useDocAnalytics("d1", true));
    expect(result.current).toEqual({ analytics: null, loading: true });
    await settle();
    expect(result.current).toEqual({ analytics: REPORT, loading: false });
    act(() => setLive({ tick: 1 }));
    await settle();
    expect(result.current.analytics).toEqual({ ...REPORT, reads: [] });
  });

  it("falls back to the open document when the server can't be reached, and follows its read tally", async () => {
    const ydoc = createDoc("# Hi\n");
    fetchMock.mockRejectedValue(new Error("offline"));
    const { result } = renderHook(() => useDocAnalytics("d1", true));
    await settle();
    expect(result.current).toEqual({ analytics: null, loading: false });
    act(() => setLive({ ydoc, join: "joined" }));
    await settle();
    expect(result.current.analytics).toEqual(docAnalytics(ydoc));
    act(() => addAgentReads(ydoc, [{ agent: "codex", owner: null, count: 1, lastAt: 5 }]));
    await settle();
    expect(result.current.analytics?.reads.map((r) => r.agent)).toEqual(["codex"]);
    fetchMock.mockResolvedValue(answer(null, false));
    act(() => setLive({ tick: 1 }));
    await settle();
    expect(result.current.analytics?.reads.map((r) => r.agent)).toEqual(["codex"]);
  });

  it("works a loose file out here, from the open document, or says there is none", async () => {
    live = { ...live, local: true };
    const { result } = renderHook(() => useDocAnalytics("local:f", true));
    await settle();
    expect(result.current.loading).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
    const ydoc = createDoc("# Hi\n");
    act(() => setLive({ ydoc, join: "joined" }));
    await settle();
    expect(result.current).toEqual({ analytics: docAnalytics(ydoc), loading: false });
    live = { ...live, local: true, ydoc: null, join: "unavailable" };
    const gone = renderHook(() => useDocAnalytics("local:g", true));
    await settle();
    expect(gone.result.current).toEqual({ analytics: null, loading: false });
  });

  it("lets a request that fails after the panel is gone fall silently", async () => {
    let fail: (e: Error) => void = () => {};
    fetchMock.mockImplementationOnce(() => new Promise((_r, reject) => (fail = reject)));
    const { result, unmount } = renderHook(() => useDocAnalytics("d1", true));
    await settle();
    unmount();
    fail(new Error("offline"));
    await settle();
    expect(result.current).toEqual({ analytics: null, loading: true });
  });

  it("asks nothing when disabled, and forgets one document on the next", async () => {
    const off = renderHook(() => useDocAnalytics("d1", false));
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(off.result.current).toEqual({ analytics: null, loading: false });
    fetchMock.mockResolvedValue(answer(REPORT));
    const { result, rerender } = renderHook(({ id }) => useDocAnalytics(id, true), { initialProps: { id: "d1" } });
    await settle();
    expect(result.current.analytics).toEqual(REPORT);
    rerender({ id: "d2" });
    expect(result.current).toEqual({ analytics: null, loading: true });
  });
});
