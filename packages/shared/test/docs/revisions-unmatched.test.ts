// When the parser's blocks and markdown-it's line ranges disagree, revisions
// still show, by their words, but cannot be spliced one by one. No text found
// so far makes them disagree; the parser is mocked to.
import { describe, expect, it, vi } from "vitest";

vi.mock("../../src/docs/markdown", async (original) => {
  const real = await original<typeof import("../../src/docs/markdown")>();
  return { ...real, unitLineRanges: (markdown: string) => (markdown.includes("odd") ? [] : real.unitLineRanges(markdown)) };
});

const { createDoc, getMarkdown, setMarkdown } = await import("../../src/docs/crdt");
const { checkpoint } = await import("../../src/docs/versions");
const { readReview } = await import("../../src/docs/review-state");
const { acceptRevisions, pendingRevisions, RevisionError } = await import("../../src/docs/revisions");

describe("blocks whose lines cannot be found", () => {
  it("are shown by their words, and refused one by one", () => {
    const doc = createDoc("One.\n");
    checkpoint(doc, { author: "Yue" });
    setMarkdown(doc, "One odd **word**.\n");
    checkpoint(doc, { author: "Sam" });
    const p = pendingRevisions({ versions: [], review: readReview(doc), markdown: getMarkdown(doc) });
    expect(p.revisions[0]).toMatchObject({ id: "u0", was: "One.", now: "One odd word." });
    expect(() => acceptRevisions(doc, ["u0"], null)).toThrow(RevisionError);
  });
});
