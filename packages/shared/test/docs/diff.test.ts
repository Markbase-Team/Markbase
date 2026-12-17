import { describe, it, expect } from "vitest";
import { diffCounts, diffSegments, diffTokens } from "../../src/docs/diff";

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
