import { describe, it, expect } from "vitest";
import { markdownToDoc } from "../../src/docs/markdown";
import { caretOffsetToPos, caretText, docText, posToCaretOffset } from "../../src/docs/anchors";

// The ProseMirror-position ↔ offset bridge that carries a caret through a content
// swap (roadmap B5). The pure offset math lives in selection.ts; these pin the
// conversion to real ProseMirror positions.

/** Every position a caret can stand at. */
function caretPositions(doc: ReturnType<typeof markdownToDoc>): number[] {
  const all: number[] = [];
  doc.descendants((node, pos) => {
    if (node.isTextblock) for (let i = 0; i <= node.content.size; i++) all.push(pos + 1 + i);
  });
  return all;
}

describe("posToCaretOffset ↔ caretOffsetToPos", () => {
  it.each([
    ["paragraphs", "hello\n\nworld\n"],
    ["an image on its own", "one\n\n![a](a.png)\n\ntwo\n"],
    ["an image among words", "one ![a](a.png) two\n"],
    ["an image in a list, over an empty bullet", "- one\n- ![a](a.png)\n- \n- two\n"],
    ["a table with an image and an empty cell", "| a | |\n|---|---|\n| ![a](a.png) | b |\n"],
    ["a code block", "```\na\n\nb\n```\n"],
  ])("gives every caret in %s an offset of its own, and the way back", (_what, md) => {
    const doc = markdownToDoc(md);
    const positions = caretPositions(doc);
    const offsets = positions.map((pos) => posToCaretOffset(doc, pos));
    expect(new Set(offsets).size).toBe(positions.length);
    expect(offsets.map((off) => caretOffsetToPos(doc, off))).toEqual(positions);
    expect(offsets.at(-1)).toBe(caretText(doc).length);
  });

  it("clamps an offset past the end to a caret at the document's end", () => {
    const doc = markdownToDoc("abc\n");
    expect(caretOffsetToPos(doc, 999)).toBe(4);
  });
});

describe("docText", () => {
  it("treats a block boundary as one separator character", () => {
    expect(docText(markdownToDoc("first\n\nsecond\n"))).toBe("first second");
  });
});
