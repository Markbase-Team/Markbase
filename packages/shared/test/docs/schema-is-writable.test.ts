import type { Node } from "@tiptap/pm/model";
import { expect, it } from "vitest";
import { docSchema } from "../../src/docs/schema";
import { asSeen, AS_WRITTEN } from "../../src/docs/inline-nesting";
import { docToMarkdown, markdownToDoc } from "../../src/docs/markdown";

// One mark or block markdown.ts cannot write makes the whole document
// unwritable. Underline was one: ⌘U saved an empty document. The CommonMark and
// GFM examples cannot show it: they cover what markdown has, not what we add.

it.each(Object.keys(docSchema.marks))("text in the mark %s can be saved", (name) => {
  const text = docSchema.text("words", [docSchema.marks[name].create()]);
  expect(docToMarkdown(docSchema.node("doc", null, [docSchema.node("paragraph", null, [text])]))).toContain("words");
});

it.each(Object.keys(docSchema.nodes).filter((name) => docSchema.nodes[name].isInGroup("block")))("the block %s can be saved", (name) => {
  const block = docSchema.nodes[name].createAndFill()!;
  expect(() => docToMarkdown(docSchema.node("doc", null, [block, docSchema.node("paragraph")]))).not.toThrow();
});

const paragraph = (...content: Node[]) => docSchema.node("doc", null, [docSchema.node("paragraph", null, content)]);
const MARKS = Object.keys(docSchema.marks).filter((name) => name !== AS_WRITTEN);
const PAIRS = MARKS.flatMap((a, i) => MARKS.slice(i).map((b) => [a, b] as const));

it.each(PAIRS)("words in %s and %s are still so when the file is opened again", (a, b) => {
  const make = (name: string) => docSchema.marks[name].create(name === "link" ? { href: "https://e.com/a" } : null);
  const words = docSchema.text("two words", make(b).addToSet([make(a)]));
  const more = docSchema.text(" more", [make(a)]);
  for (const line of [[words], [words, more], [docSchema.text("before "), words, docSchema.text(" after")]]) {
    const doc = paragraph(...line);
    expect(asSeen(markdownToDoc(docToMarkdown(doc))).toString()).toBe(doc.toString());
  }
});
