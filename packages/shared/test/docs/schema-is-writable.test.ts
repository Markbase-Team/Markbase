import { expect, it } from "vitest";
import { docSchema } from "../../src/docs/schema";
import { docToMarkdown } from "../../src/docs/markdown";

// One mark or block markdown.ts cannot write makes the whole document
// unwritable. Underline was one: ⌘U saved an empty document.

it.each(Object.keys(docSchema.marks))("text in the mark %s can be saved", (name) => {
  const text = docSchema.text("words", [docSchema.marks[name].create()]);
  expect(docToMarkdown(docSchema.node("doc", null, [docSchema.node("paragraph", null, [text])]))).toContain("words");
});

it.each(Object.keys(docSchema.nodes).filter((name) => docSchema.nodes[name].isInGroup("block")))("the block %s can be saved", (name) => {
  const block = docSchema.nodes[name].createAndFill()!;
  expect(() => docToMarkdown(docSchema.node("doc", null, [block, docSchema.node("paragraph")]))).not.toThrow();
});
