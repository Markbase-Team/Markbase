// @vitest-environment jsdom
import "./ui/setup";
import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkpoint, createDoc, setMarkdown } from "@markbase/shared/docs";
import type * as Y from "yjs";

// The document's history read from its own CRDT, and the timeline worked out
// from it where the server will not answer (a guest, a file with no server copy).

let doc: Y.Doc;
const release = vi.fn();
vi.mock("../src/ui/doc-crdt-pool", () => ({
  docCrdtPool: () => ({ join: () => Promise.resolve({ doc }), release }),
}));
vi.mock("../src/ui/ports", () => ({ useDocsPorts: () => ({}) }));
let breakTimeline = false;
vi.mock("@markbase/shared/docs", async (importOriginal) => {
  const real = await importOriginal<typeof import("@markbase/shared/docs")>();
  return {
    ...real,
    timelineOf: (input: Parameters<typeof real.timelineOf>[0]) => {
      if (breakTimeline) throw new Error("corrupt");
      return real.timelineOf(input);
    },
  };
});

const { useDocVersions } = await import("../src/ui/use-doc-versions");

function history(): Y.Doc {
  const d = createDoc("# Plan\n\nShip on Friday.\n");
  checkpoint(d, { author: "Sam", at: Date.parse("2026-12-01T10:00:00Z") });
  setMarkdown(d, "# Plan\n\nShip on Thursday.\n");
  checkpoint(d, { author: "Jessie", agents: ["claude"], at: Date.parse("2026-12-02T10:00:00Z") });
  return d;
}

afterEach(() => {
  breakTimeline = false;
});

describe("useDocVersions", () => {
  it("works out the timeline from the versions alone: who made it, and each change with its version", async () => {
    doc = history();
    const { result } = renderHook(() => useDocVersions("d1", true));
    expect(result.current.timeline).toBeNull();
    await waitFor(() => expect(result.current.timeline).not.toBeNull());
    const events = result.current.timeline!.events;
    expect(events.map((e) => [e.kind, e.actor.name, e.fields.version])).toEqual([
      ["doc.created", "Sam", 0],
      ["doc.edited", "Jessie's Claude", 1],
    ]);
    expect(events[1].fields.text).toContain("Thursday");
    expect(result.current.timeline!.last_check).toBeNull();
  });

  it("has no timeline when the versions cannot be read, rather than failing the panel", async () => {
    doc = history();
    breakTimeline = true;
    const { result } = renderHook(() => useDocVersions("d1", true));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.versions).toHaveLength(2);
    expect(result.current.timeline).toBeNull();
  });
});
