import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { noteRejected, rejectedOn, sourcesOfChange, withoutRejected, type RejectedChange } from "../../src/docs";

// A change somebody rejected on a page the dream writes does not come back
// with the next dream, however it is worded then.

const [A, B] = ["aaaaaaaa-0000-4000-8000-000000000001", "bbbbbbbb-0000-4000-8000-000000000001"];
const at = "2026-12-29T00:00:00.000Z";
const price = `- The price is 9. [Pricing](${A}): "costs 9"`;
const raised = `- The price is 12. [News](${B}): "now 12"`;
const seats = `- Seats are free. [Pricing](${A}): "free seats"`;
const page = (...lines: string[]) => `## Money\n\n${lines.join("\n")}\n`;

/** What is kept once a page that said `before` says `after` again. */
function rejecting(before: string, after: string): RejectedChange[] {
  const doc = new Y.Doc();
  noteRejected(doc, before, after, at);
  return rejectedOn(doc);
}

describe("what was rejected on a page", () => {
  it("is each line that was put back, taken out again, or not to go", () => {
    expect(rejecting(page(raised, seats), page(price, seats))).toEqual([{ was: price, now: raised, at }]);
    expect(rejecting(page(price, seats), page(price))).toEqual([{ was: null, now: seats, at }]);
    expect(rejecting(page(price), page(price, seats))).toEqual([{ was: seats, now: null, at }]);
    expect(rejecting(page(price), page(price))).toEqual([]);
  });

  it("is kept once, the newest, and names what it rests on", () => {
    const doc = new Y.Doc();
    noteRejected(doc, page(raised), page(price), at);
    noteRejected(doc, page(price, seats), page(price), at);
    noteRejected(doc, page(raised), page(price), "2026-12-30T00:00:00.000Z");
    expect(rejectedOn(doc).map((r) => [r.now, r.at.slice(8, 10)])).toEqual([[seats, "29"], [raised, "30"]]);
    expect(sourcesOfChange(rejectedOn(doc)[1])).toEqual([A, B]);
    expect(sourcesOfChange({ was: null, now: "No source." })).toEqual([]);
  });
});

describe("the next dream's text", () => {
  it("loses a change to a line that was to stay, in other words too, and keeps the rest", () => {
    const rejected = rejecting(page(raised, seats), page(price, seats));
    const reworded = `- The price is 12 now. [News](${B}): "now 12"`;
    const more = `- Refunds take 5 days. [Support](${B}): "5 days"`;
    expect(withoutRejected(page(price, seats), page(reworded, seats, more), rejected)).toBe(page(price, seats, more));
  });

  it("does not take out a line that was to stay, nor add one that was not wanted", () => {
    expect(withoutRejected(page(price, seats), page(price), rejecting(page(price), page(price, seats)))).toBe(page(price, seats));
    const unwanted = rejecting(page(price, raised), page(price));
    expect(withoutRejected(page(price), page(price, raised), unwanted)).toBe(page(price));
    // The same quote, said in another way.
    expect(withoutRejected(page(price), page(price, `- It went up to 12, says the news. [News](${B}): "now 12"`), unwanted)).toBe(page(price));
  });

  it("is as it was written where nothing of it was rejected", () => {
    const next = page(price, raised);
    expect(withoutRejected(page(price), next, [])).toBe(next);
    expect(withoutRejected(page(price), next, rejecting(page(price), page(price, seats)))).toBe(next);
  });
});
