import { describe, expect, it } from "vitest";
import { docJsonToMarkdown, docToMarkdown, markdownToDoc, type DocJSON } from "../../src/docs";

// A list whose first item is still empty, under a line of its parent item. Saved
// on the very next line, `- ` underlined that line and it came back as a heading.

const p = (...content: DocJSON[]): DocJSON => ({ type: "paragraph", ...(content.length ? { content } : {}) }) as DocJSON;
const text = (t: string): DocJSON => ({ type: "text", text: t }) as DocJSON;
const image = { type: "image", attrs: { src: "assets/a.png", alt: "a" } } as unknown as DocJSON;
const list = (type: string, items: DocJSON[], attrs?: object): DocJSON =>
  ({ type, ...(attrs ? { attrs } : {}), content: items }) as unknown as DocJSON;
const item = (...content: DocJSON[]): DocJSON => ({ type: "listItem", content }) as unknown as DocJSON;

/** The shape of a saved document read back: type names and text. */
const shape = (md: string): string => markdownToDoc(md).firstChild!.toString();

describe("an empty first sub-bullet", () => {
  it.each([
    ["under words", p(text("one")), 'paragraph("one")'],
    ["under an image", p(image), "paragraph(image)"],
  ])("%s stays a bullet when the document is read back", (_what, line, read) => {
    const md = docJsonToMarkdown({
      type: "doc",
      content: [list("bulletList", [item(line, list("bulletList", [item(p()), item(p(text("two")))]))])],
    } as unknown as DocJSON);
    expect(shape(md)).toBe(
      `bulletList(listItem(${read}, bulletList(listItem(paragraph), listItem(paragraph("two")))))`
    );
    expect(docToMarkdown(markdownToDoc(md)).trimEnd()).toBe(md.trimEnd());
  });

  it.each([
    ["an empty numbered item", [item(p()), item(p(text("two")))], 1],
    ["a numbered list that starts at 3", [item(p(text("three")))], 3],
  ])("keeps %s a list too", (_what, items, start) => {
    const md = docJsonToMarkdown({
      type: "doc",
      content: [list("bulletList", [item(p(text("one")), list("orderedList", items, { start }))])],
    } as unknown as DocJSON);
    expect(shape(md)).toContain('paragraph("one"), orderedList(listItem(');
  });

  it("adds no blank line before a sub-list with words in it", () => {
    const md = "- one\n  - two\n- three";
    expect(docToMarkdown(markdownToDoc(md)).trimEnd()).toBe(md);
  });
});
