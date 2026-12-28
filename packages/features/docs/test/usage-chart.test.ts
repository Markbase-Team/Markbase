import { describe, expect, it } from "vitest";
import { scaleTop } from "../src/ui/usage-chart";

describe("the scale of the usage chart", () => {
  it("tops at a round number no bar passes", () => {
    expect([1, 2, 3, 5, 7, 11, 100, 101, 452, 61_000].map(scaleTop)).toEqual([2, 2, 4, 6, 10, 20, 100, 200, 600, 100_000]);
  });
});
