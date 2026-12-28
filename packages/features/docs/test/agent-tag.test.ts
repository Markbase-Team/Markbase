import { describe, expect, it } from "vitest";
import { tagSpot, type Box } from "../src/ui/agent-tag";

// A cursor at x=100 in a line 20 high, on a page 600 wide.
const caret: Box = { left: 100, right: 102, top: 200, bottom: 220 };
const tag = { width: 80, height: 18 };
const page = { left: 0, right: 600 };
const words = (left: number, top: number, right: number): Box => ({ left, right, top, bottom: top + 20 });
const own = words(0, 200, 100);
const over = words(0, 178, 400);
const after = words(104, 200, 400);
const under = words(0, 222, 400);

describe("where an agent's name goes", () => {
  it("is over the cursor when nothing is written there", () => {
    expect(tagSpot(caret, tag, page, [own])).toEqual({ spot: "above", left: 100, top: 182 });
    // A line that ends before the cursor is not under the name.
    expect(tagSpot(caret, tag, page, [own, words(0, 178, 95)])?.spot).toBe("above");
  });

  it("is beside it under a line of words, then below, then at the end of the line", () => {
    expect(tagSpot(caret, tag, page, [own, over])).toEqual({ spot: "beside", left: 108, top: 201 });
    expect(tagSpot(caret, tag, page, [own, over, after])).toEqual({ spot: "below", left: 100, top: 220 });
    expect(tagSpot(caret, tag, page, [own, over, after, under])).toEqual({ spot: "edge", left: 520, top: 201 });
  });

  it("is left out when every spot covers words", () => {
    expect(tagSpot(caret, tag, page, [own, over, words(104, 200, 600), under])).toBeNull();
    // At the end of a full line the edge would be over the cursor itself.
    const end: Box = { left: 590, right: 592, top: 200, bottom: 220 };
    expect(tagSpot(end, tag, page, [words(0, 178, 600), words(0, 222, 600)])).toBeNull();
  });

  it("stays where it was while that is clear, and stays on the page", () => {
    expect(tagSpot(caret, tag, page, [own], "beside")?.spot).toBe("beside");
    expect(tagSpot(caret, tag, page, [own, after], "beside")?.spot).toBe("above");
    // Back to the cursor as soon as there is room.
    expect(tagSpot(caret, tag, page, [own, over], "edge")?.spot).toBe("beside");
    const end: Box = { left: 590, right: 592, top: 200, bottom: 220 };
    expect(tagSpot(end, tag, page, [], "beside")).toEqual({ spot: "above", left: 520, top: 182 });
  });
});
