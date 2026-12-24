// @vitest-environment jsdom
/// <reference lib="dom" />
import { describe, expect, it } from "vitest";
import { DOMParser as PMDOMParser, DOMSerializer } from "@tiptap/pm/model";
import { docToMarkdown, markdownToDoc } from "../../src/docs/markdown";
import { docSchema } from "../../src/docs/schema";

// An embed copied out of one editor arrives in another as HTML. The image keeps
// its `data-embed`, so it is still written back as Obsidian's `![[…]]`.

const parse = (html: string) => {
  const el = document.createElement("div");
  el.innerHTML = html;
  return PMDOMParser.fromSchema(docSchema).parse(el);
};

const html = (md: string) => {
  const out = document.createElement("div");
  out.appendChild(DOMSerializer.fromSchema(docSchema).serializeFragment(markdownToDoc(md).content));
  return out.innerHTML;
};

describe("an embed copied as HTML", () => {
  it("carries its bar, and a plain image does not", () => {
    expect(html("![[d.png|300]]")).toContain('data-embed="300"');
    expect(html("![d](d.png)")).not.toContain("data-embed");
  });
});

describe("an embed pasted as HTML", () => {
  it("is still an embed", () => {
    expect(docToMarkdown(parse('<p><img src="d.png" data-embed="300" width="300"></p>'))).toBe("![[d.png|300]]");
  });

  it("is a plain image when it never was one", () => {
    expect(docToMarkdown(parse('<p><img src="d.png" alt="d"></p>'))).toBe("![d](d.png)");
  });
});
