// @vitest-environment jsdom
import "./ui/setup";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { acceptRevisions, applyAnchoredEdit, archiveOldVersions, checkpoint, createDoc, noteTypist, revisionsOf, setTracking } from "@markbase/shared/docs";
import { liveRevisions, useLiveRevisions } from "../src/ui/use-live-revisions";

// The marks, worked out from the open document: with the text they mark and
// while typing goes on, the same as the server would say, and none for the
// reader's own typing.

const TEXT = "Plan.\n\n- one\n- two\n";
function docWith(): Y.Doc {
  const doc = createDoc(TEXT);
  checkpoint(doc, { author: "Ada" });
  return doc;
}
/** `name` types at the end of a line, in a window of their own. */
function types(doc: Y.Doc, name: string, quote: string, more: string): void {
  const window = new Y.Doc();
  Y.applyUpdate(window, Y.encodeStateAsUpdate(doc));
  noteTypist(window, name);
  applyAnchoredEdit(window, { quote, insert: quote + more });
  Y.applyUpdate(doc, Y.encodeStateAsUpdate(window), "remote");
}
const frame = () => act(() => void vi.advanceTimersByTime(20));

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("useLiveRevisions", () => {
  it("marks a teammate's typing by the next frame, and keeps up while it goes on", () => {
    const doc = docWith();
    const { result } = renderHook(() => useLiveRevisions(doc, "Ada"));
    frame();
    expect(result.current?.changes.units).toEqual([]);
    let said = "one";
    for (const key of [" a", "p", "p", "l", "e"]) {
      types(doc, "Ben", said, key);
      said += key;
      // A slow machine makes it rest between readings; far less than the pause the server's answer waits for.
      act(() => void vi.advanceTimersByTime(200));
      expect(result.current?.latest().revisions.map((r) => [r.now, r.by.map((b) => b.name)])).toEqual([[`- ${said}`, ["Ben"]]]);
    }
    expect(result.current?.changes.units).toMatchObject([{ index: 1, kind: "changed", was: "one" }]);
  });

  it("does not mark the reader's own typing, and gives the same object while nothing marked changes", () => {
    const doc = docWith();
    const { result } = renderHook(() => useLiveRevisions(doc, "Ada"));
    frame();
    const before = result.current;
    const base = before!.latest().base;
    types(doc, "Ada", "two", " pears");
    act(() => void vi.advanceTimersByTime(200));
    expect(result.current).toBe(before);
    // The text the ids are good for has moved on all the same.
    expect(result.current!.latest().base).not.toBe(base);
  });

  it("follows an accept and the tracking switch", () => {
    const doc = docWith();
    types(doc, "Ben", "one", " apple");
    const { result } = renderHook(() => useLiveRevisions(doc, "Ada"));
    frame();
    expect(result.current?.changes.units).toHaveLength(1);
    acceptRevisions(doc, "all", "Ada");
    act(() => void vi.advanceTimersByTime(200));
    expect(result.current?.changes.units).toEqual([]);
    setTracking(doc, false);
    act(() => void vi.advanceTimersByTime(200));
    expect(result.current?.tracking).toBe(false);
  });

  it("says nothing without a document or a reader, nor of the document before", () => {
    const doc = docWith();
    const { result, rerender } = renderHook(({ d, v }) => useLiveRevisions(d, v), { initialProps: { d: null as Y.Doc | null, v: "Ada" as string | undefined } });
    frame();
    expect(result.current).toBeNull();
    rerender({ d: doc, v: undefined });
    frame();
    expect(result.current).toBeNull();
    rerender({ d: doc, v: "Ada" });
    frame();
    expect(result.current).not.toBeNull();
    rerender({ d: docWith(), v: "Ada" });
    expect(result.current).toBeNull();
  });
});

describe("liveRevisions", () => {
  it("leaves it to the server when the versions it needs are in the archive", () => {
    const doc = docWith();
    let said = "one";
    for (let i = 0; i < 30; i++) {
      applyAnchoredEdit(doc, { quote: said, insert: `one ${i}` });
      said = `one ${i}`;
      checkpoint(doc, { author: "Ada", agents: ["claude"] });
    }
    expect(liveRevisions(doc, "Ada")).toEqual(revisionsOf(doc, "Ada"));
    expect(archiveOldVersions(doc, { keep: 2, at: 5, most: 5 }).length).toBeGreaterThan(0);
    expect(liveRevisions(doc, "Ada")).toBeNull();
  });
});
