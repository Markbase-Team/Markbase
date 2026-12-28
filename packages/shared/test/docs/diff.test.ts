import { describe, it, expect } from "vitest";
import { diffCounts, diffSegments, diffToRead, diffTokens } from "../../src/docs/diff";

describe("diffCounts", () => {
  it("counts words added and removed", () => {
    const { added, removed } = diffCounts(
      "the quick brown fox",
      "the slow brown fox jumps"
    );
    expect(added).toBe(2); // "slow", "jumps"
    expect(removed).toBe(1); // "quick"
  });

  it("is zero for identical text", () => {
    expect(diffCounts("same text", "same text")).toEqual({
      added: 0,
      removed: 0,
    });
  });

  it("counts pure insertion", () => {
    expect(diffCounts("", "three new words").added).toBe(3);
  });
});

describe("diffSegments", () => {
  it("marks added and removed segments", () => {
    const segs = diffSegments("hello world", "hello brave world");
    expect(segs.some((s) => s.added && s.value.includes("brave"))).toBe(true);
    expect(segs.some((s) => !s.added && !s.removed)).toBe(true); // unchanged parts
  });
});

describe("diffTokens", () => {
  it("swaps whole words, split on whitespace only", () => {
    expect(diffTokens("charges to POST /v1/pay now", "charges to POST /v2/checkout now")).toEqual([
      { value: "charges to POST ", added: false, removed: false },
      { value: "/v1/pay ", added: false, removed: true },
      { value: "/v2/checkout ", added: true, removed: false },
      { value: "now", added: false, removed: false },
    ]);
    // Different words are not interleaved on the spaces between them.
    expect(diffTokens("  keep for now.", "  keep after the cut.")).toEqual([
      { value: "  keep ", added: false, removed: false },
      { value: "for now.", added: false, removed: true },
      { value: "after the cut.", added: true, removed: false },
    ]);
    expect(diffTokens("", "")).toEqual([]);
    // A last word is the same word with more after it; the kept text is the new one's.
    expect(diffTokens("cut.", "cut. Then ship.")).toEqual([
      { value: "cut. ", added: false, removed: false },
      { value: "Then ship.", added: true, removed: false },
    ]);
  });
});

describe("diffToRead", () => {
  const read = (a: string, b: string) => diffToRead(a, b).map((s) => (s.removed ? `-${s.value}` : s.added ? `+${s.value}` : s.value));

  it("does not cut a rewritten sentence in two at a word the new one happens to have", () => {
    const now = "The budget is 400 euros a person. Train tickets do not count.";
    expect(read("The budget is not decided yet.", now)).toEqual(["The budget is ", "-not decided yet.", "+400 euros a person. Train tickets do not count."]);
  });

  it("keeps a word between small changes, among additions alone, and two words or more", () => {
    expect(read("one and two", "1 and 2")).toEqual(["-one ", "+1 ", "and ", "-two", "+2"]);
    expect(read("budget", "the whole new budget was approved today")).toEqual(["+the whole new ", "budget ", "+was approved today"]);
    expect(read("something longer we build something longer", "another thing entirely we build another thing entirely")).toContain("we build ");
    expect(read("", "")).toEqual([]);
  });
});
