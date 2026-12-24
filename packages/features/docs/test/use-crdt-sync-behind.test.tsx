// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Editor } from "@tiptap/core";
import { checkpoint, createDoc, docExtensions, getMarkdown, mergeSnapshot, restore, setMarkdown, snapshot, versionContent, versionCount } from "@markbase/shared/docs";
import { useCrdtSync } from "../src/ui/use-crdt-sync";
import type { CrdtPort } from "../src/ui/ports";

// An open window that has missed edits: it shows them when someone comes back
// to it, and never records a version of the whole text without them.

const cloud = vi.hoisted(() => ({ state: new Uint8Array() as Uint8Array, reachable: true }));

vi.mock("../src/ui/ports", async (original) => {
  const crdt: CrdtPort = {
    load: async () => cloud.state,
    loadNewer: async () => {
      if (!cloud.reachable) throw new Error("offline");
      return cloud.state;
    },
    has: async () => true,
    save: async (_id, bytes) => void (cloud.state = mergeSnapshot(cloud.state, bytes).state),
    onUpdate: () => () => {}, // the connection that was lost
    onRefresh: () => () => {},
  };
  const ports = { crdt, localFile: null };
  return { ...(await original<object>()), useDocsPorts: () => ports };
});

function agentEdits(from: string, to: string): void {
  const doc = restore(cloud.state);
  setMarkdown(doc, getMarkdown(doc).replace(from, to));
  checkpoint(doc, { agents: ["claude"] });
  cloud.state = mergeSnapshot(cloud.state, snapshot(doc)).state;
}

/** The text of the newest version saved, and how many there are. */
function saved(): { versions: number; last: string } {
  const doc = restore(cloud.state);
  const versions = versionCount(doc);
  return { versions, last: versionContent(doc, versions - 1) };
}

async function open(docId: string): Promise<Editor> {
  const seed = createDoc("first\n\nsecond\n");
  checkpoint(seed, { agents: ["claude"] });
  cloud.state = snapshot(seed);
  cloud.reachable = true;
  const editor = new Editor({ extensions: docExtensions });
  renderHook(() => useCrdtSync(editor, docId, "", true, undefined, 0, "Jessie"));
  await act(() => vi.advanceTimersByTimeAsync(10));
  expect(editor.getText()).toContain("first");
  return editor;
}

describe("useCrdtSync: a window that missed edits", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("shows them when the tab is looked at again", async () => {
    const editor = await open("d1");
    agentEdits("first", "first, by an agent");
    document.dispatchEvent(new Event("visibilitychange"));
    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(editor.getText()).toContain("first, by an agent");
  });

  it("records a version with them in it", async () => {
    const editor = await open("d2");
    agentEdits("first", "first, by an agent");
    editor.commands.insertContentAt(editor.state.doc.content.size - 1, " typed");
    await act(() => vi.advanceTimersByTimeAsync(5 * 60_000));
    expect(saved().versions).toBe(3);
    expect(saved().last).toContain("first, by an agent");
    expect(saved().last).toContain("second typed");
  });

  it("waits with the version while the server cannot be asked", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const editor = await open("d3");
    agentEdits("first", "first, by an agent");
    cloud.reachable = false;
    editor.commands.insertContentAt(editor.state.doc.content.size - 1, " typed");
    await act(() => vi.advanceTimersByTimeAsync(5 * 60_000));
    expect(saved().versions).toBe(2);
    cloud.reachable = true;
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(saved().versions).toBe(3);
    expect(saved().last).toContain("first, by an agent");
  });
});
