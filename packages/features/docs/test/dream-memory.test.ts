import { describe, expect, it } from "vitest";
import { memoryWithout } from "../src/server/dream-memory";
import type { MarkdreamMemory } from "../src/server/markdream";

const page = (slug: string, mergedInto: string | null = null) => ({ slug, mergedInto });
const memory = (): MarkdreamMemory => ({
  version: 1,
  dream: {
    docs: { pay: { hash: "1" }, keep: { hash: "2" } },
    pending: { pay: {} },
    pages: { p1: page("people"), p2: page("wages"), p3: page("money", "p2"), p4: page("cash", "p3") },
    moved: { old: "wages", cash: "money", team: "people" },
    marks: ["Disputed, ask a person: Pay says 9000."],
  },
  check: { docs: { pay: "1", keep: "2" }, pairs: { a: { docs: ["keep", "pay"] }, b: { docs: ["keep", "other"] } } },
  pages: { p1: { description: "Who earns 9000" }, p2: { description: "Wages" } },
});

describe("what the dream remembers", () => {
  it("is as it was when no document was made private", () => {
    const m = memory();
    expect(memoryWithout(m, [], [], [])).toBe(m);
  });

  it("holds nothing of a document that was, nor of the pages that went with it", () => {
    const m = memory();
    expect(memoryWithout(m, ["pay"], ["p1", "p9"], ["p2", "p8"])).toEqual({
      version: 1,
      dream: { docs: { keep: { hash: "2" } }, pending: {}, pages: { p1: page("people") }, moved: { team: "people" } },
      check: { docs: { keep: "2" }, pairs: { b: { docs: ["keep", "other"] } } },
      pages: { p1: { description: "" } },
    });
    // The one it was given is not changed.
    expect(m).toEqual(memory());
  });

  it("may have nothing pending", () => {
    const m = memory();
    delete m.dream.pending;
    expect(memoryWithout(m, ["pay"], [], []).dream.pending).toBeUndefined();
  });
});
