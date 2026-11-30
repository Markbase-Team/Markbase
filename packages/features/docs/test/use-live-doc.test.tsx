// @vitest-environment jsdom
import "./ui/setup";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";

// The hook every panel beside the editor shares: join the editor's open
// document from the pool, tick a moment after a change settles, and let go
// when the panel does.

let joins: Record<string, Promise<{ doc: Y.Doc }> | null>;
const release = vi.fn();
const joinCalls: string[] = [];
vi.mock("../src/ui/doc-crdt-pool", () => ({
  docCrdtPool: () => ({
    join: (id: string) => {
      joinCalls.push(id);
      return joins[id] ?? null;
    },
    release: (id: string) => release(id),
  }),
}));
// One object: the hook's effect depends on the ports, as the real context gives one value.
const PORTS = {};
vi.mock("../src/ui/ports", () => ({ useDocsPorts: () => PORTS }));
vi.mock("../src/ui/local-file-crdt", () => ({ isLocalDocId: (id: string) => id.startsWith("local:") }));

const { useLiveDoc } = await import("../src/ui/use-live-doc");

const settle = () => act(async () => {});

beforeEach(() => {
  vi.useFakeTimers();
  joins = {};
  joinCalls.length = 0;
  release.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("useLiveDoc", () => {
  it("joins the open document and ticks after a change settles, then once more later", async () => {
    const doc = new Y.Doc();
    joins.d1 = Promise.resolve({ doc });
    const { result, unmount } = renderHook(() => useLiveDoc("d1", true));
    expect(result.current).toMatchObject({ ydoc: null, tick: 0, local: false, join: "pending" });
    await settle();
    expect(result.current.ydoc).toBe(doc);
    expect(result.current.join).toBe("joined");
    act(() => {
      doc.getText("t").insert(0, "x");
    });
    expect(result.current.tick).toBe(0);
    act(() => void vi.advanceTimersByTime(1_500));
    expect(result.current.tick).toBe(1);
    act(() => void vi.advanceTimersByTime(4_500));
    expect(result.current.tick).toBe(2);
    // Two changes in quick succession settle once.
    act(() => {
      doc.getText("t").insert(0, "y");
      vi.advanceTimersByTime(1_000);
      doc.getText("t").insert(0, "z");
      vi.advanceTimersByTime(1_000);
    });
    expect(result.current.tick).toBe(2);
    act(() => void vi.advanceTimersByTime(500));
    expect(result.current.tick).toBe(3);
    unmount();
    expect(release).toHaveBeenCalledWith("d1");
    act(() => {
      doc.getText("t").insert(0, "w");
      vi.advanceTimersByTime(10_000);
    });
    expect(result.current.tick).toBe(3);
  });

  it("settles sooner for a loose file, which has no server to wait for", async () => {
    const doc = new Y.Doc();
    joins["local:f"] = Promise.resolve({ doc });
    const { result } = renderHook(() => useLiveDoc("local:f", true));
    await settle();
    expect(result.current.local).toBe(true);
    act(() => {
      doc.getText("t").insert(0, "x");
      vi.advanceTimersByTime(600);
    });
    expect(result.current.tick).toBe(1);
    act(() => void vi.advanceTimersByTime(10_000));
    expect(result.current.tick).toBe(1);
  });

  it("looks again for a document the editor hasn't opened yet, and gives up after a while", async () => {
    const { result } = renderHook(() => useLiveDoc("d2", true));
    await settle();
    expect(joinCalls).toEqual(["d2"]);
    const doc = new Y.Doc();
    joins.d2 = Promise.resolve({ doc });
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(joinCalls).toEqual(["d2", "d2"]);
    expect(result.current.ydoc).toBe(doc);

    joins = {};
    const gone = renderHook(() => useLiveDoc("d3", true));
    for (let i = 0; i < 21; i++) {
      await act(async () => {
        vi.advanceTimersByTime(300);
      });
    }
    expect(gone.result.current.join).toBe("unavailable");
    expect(joinCalls.filter((c) => c === "d3")).toHaveLength(21);
  });

  it("lets go of a document that failed to open, or that it left before it opened", async () => {
    // Rejected before anyone awaits it: told it is handled, or Node reports it.
    const failed = Promise.reject<{ doc: Y.Doc }>(new Error("no"));
    failed.catch(() => {});
    joins.d4 = failed;
    const { result } = renderHook(() => useLiveDoc("d4", true));
    await settle();
    expect(result.current.join).toBe("unavailable");
    expect(release).toHaveBeenCalledWith("d4");

    let open: (v: { doc: Y.Doc }) => void = () => {};
    joins.d5 = new Promise((r) => (open = r));
    const { unmount } = renderHook(() => useLiveDoc("d5", true));
    await settle();
    unmount();
    open({ doc: new Y.Doc() });
    await settle();
    expect(release).toHaveBeenCalledWith("d5");
  });

  it("joins nothing when disabled, and forgets one document's state on the next", async () => {
    const { result, rerender } = renderHook(({ id, on }) => useLiveDoc(id, on), { initialProps: { id: "d6", on: false } });
    await settle();
    expect(joinCalls).toEqual([]);
    const doc = new Y.Doc();
    joins.d6 = Promise.resolve({ doc });
    rerender({ id: "d6", on: true });
    await settle();
    expect(result.current.ydoc).toBe(doc);
    joins.d7 = Promise.resolve({ doc: new Y.Doc() });
    rerender({ id: "d7", on: true });
    expect(result.current).toMatchObject({ ydoc: null, tick: 0, join: "pending" });
    expect(release).toHaveBeenCalledWith("d6");
  });
});
