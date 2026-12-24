import { describe, it, expect } from "vitest";
import { Node, Slice, Fragment } from "prosemirror-model";
import { ReplaceStep } from "prosemirror-transform";
import { docSchema } from "../../src/docs/schema";
import { markdownToDoc, docToMarkdown } from "../../src/docs/markdown";
import { applySteps } from "../../src/docs/steps";
import { quoteAsRead, quoteRangeIn, resolveQuoteToRange } from "../../src/docs/anchors";

const SAMPLE = `# Install

Run the worker once.

- step one
- step two
`;

// Build a ReplaceStep that swaps the range [from,to) for some plain text — the
// shape an inline edit produces.
function replaceWithText(from: number, to: number, text: string): ReplaceStep {
  const slice = text
    ? new Slice(Fragment.from(docSchema.text(text)), 0, 0)
    : Slice.empty;
  return new ReplaceStep(from, to, slice);
}

describe("markdown round-trip", () => {
  it("normalizes to a stable fixed point (md -> doc -> md is idempotent)", () => {
    const once = docToMarkdown(markdownToDoc(SAMPLE));
    const twice = docToMarkdown(markdownToDoc(once));
    expect(twice).toBe(once);
  });

  it("preserves content through the round-trip", () => {
    const md = docToMarkdown(markdownToDoc(SAMPLE));
    expect(md).toContain("# Install");
    expect(md).toContain("Run the worker once.");
    expect(md).toContain("step one");
  });
});

describe("anchors", () => {
  it("resolves a quote to a position range that reads back as the quote", () => {
    const doc = markdownToDoc("Run the worker once.");
    const anchor = resolveQuoteToRange(doc.toJSON(), "worker");
    expect(anchor).not.toBeNull();
    const text = doc.textBetween(anchor!.from, anchor!.to);
    expect(text).toBe("worker");
  });

  it("returns null for a quote that isn't present", () => {
    const doc = markdownToDoc("Run the worker once.");
    expect(resolveQuoteToRange(doc.toJSON(), "nonexistent")).toBeNull();
  });
});

describe("apply steps (client/server parity)", () => {
  it("applies a ReplaceStep and the serialized markdown reflects it", () => {
    const doc = markdownToDoc("Run the worker once.");
    const anchor = resolveQuoteToRange(doc.toJSON(), "once")!;
    const step = replaceWithText(anchor.from, anchor.to, "twice");

    const newJson = applySteps(doc.toJSON(), [step.toJSON()]);
    const newDoc = Node.fromJSON(docSchema, newJson);
    expect(docToMarkdown(newDoc).trim()).toBe("Run the worker twice.");
  });

  it("throws on a step that doesn't fit the document", () => {
    const doc = markdownToDoc("short");
    const badStep = replaceWithText(999, 1000, "x");
    expect(() => applySteps(doc.toJSON(), [badStep.toJSON()])).toThrow();
  });
});

describe("a passage of markdown, in the open editor", () => {
  it("is found by what it reads as, not how it is written", () => {
    const doc = markdownToDoc("# T\n\n- The **annual** plan: [15%](x.md)\n\nMore.");
    const quote = quoteAsRead("- The **annual** plan: [15%](x.md)");
    expect(quote).toBe("The annual plan: 15%");
    const at = quoteRangeIn(doc, quote)!;
    expect(doc.textBetween(at.from, at.to)).toBe(quote);
    expect(quoteRangeIn(doc, "")).toBeNull();
    expect(quoteRangeIn(doc, "gone")).toBeNull();
  });
});
