import { describe, it, expect } from "vitest";
import { markdownToDoc, docToMarkdown } from "../../src/docs/markdown";
import { asSeen } from "../../src/docs/inline-nesting";
import { excerpt, markdownToHtml } from "../../src/docs/html";
import { docExcerpt } from "../../src/docs/excerpt";
import { VIEW_LIB_JS } from "../../src/docs/apps/page";
import { changedBlocks } from "../../src/docs/doc-events";
import { docSchema } from "../../src/docs/schema";

const save = (markdown: string): string => docToMarkdown(markdownToDoc(markdown));
const p = (...content: object[]) => ({ type: "paragraph", content });
const text = (words: string, ...marks: string[]) => ({ type: "text", text: words, marks: marks.map((type) => ({ type })) });
const write = (...content: object[]): string => docToMarkdown(docSchema.nodeFromJSON({ type: "doc", content }));

describe("saving leaves the file as its author wrote it", () => {
  const kept: Record<string, string> = {
    "a link on inline code": "See [`foo()`](https://e.com/foo).",
    "bold and struck inline code": "**`npm run`** and ~~`old`~~",
    "formatting and links in a table": "| **a** | [l](u.md) |\n| --- | --- |\n| `x` | ![i](a.png) |",
    "column alignment": "| a | b | c |\n| :--- | :---: | ---: |\n| 1 | 2 | 3 |",
    "a pipe in a table cell": "| a |\n| --- |\n| x \\| `y \\| z` |",
    "a line break in a table cell": "| a |\n| --- |\n| x<br>y |",
    "a table with text after it": "| a |\n| --- |\n| 1 |\n\nafter",
    escapes: "\\*not italic\\* costs \\$5, \\#not-a-tag",
    entities: "a&nbsp;b &copy; &amp;lt;",
    "a callout": "> [!NOTE]\n> Read this\n> and this",
    "lines of a paragraph": "one\ntwo\nthree",
    "lines inside bold": "**one\ntwo**",
    "a display formula": "$$\na_1 + b_2\n$$",
    "HTML lines": "<details>\n<summary>S</summary>\n\nhi\n\n</details>",
    "a footnote that is only a link": "text[^1]\n\n[^1]: https://e.com\n[^2]: b",
    "an address with brackets in it": "[w](https://en.wikipedia.org/wiki/A_(b))",
    "an email autolink": "<a@b.com>",
    "a heading in a list item": "- # A\n- b",
    "a list item that is code": "1. ```\n   a\n\n   b\n   ```\n2. c",
    "a quote in a list item": "- > q",
    "a rule in a list item": "- ***",
    "code that contains a fence": "````md\n```js\nx\n```\n````",
    "a list of ten": Array.from({ length: 10 }, (_, i) => `${i + 1}. x`).join("\n"),
    "a list from zero": "0. a\n1. b",
    "bold beside full-width punctuation": "**注意：**世界",
    "an escaped checkbox": "- \\[ ] a",
    "an underline": "a <u>b **c** `</u>` [d](e)</u> f<u>g</u>",
    "an underline that ends on a space": "<u>a </u>b",
    "underlines in other blocks": "# <u>a</u>\n\n- [ ] <u>b</u>\n\n| <u>c</u> |\n| --- |",
    "tags that are not an underline": "<u>a <u></u> \\<u>b</u> `<u>c</u>` <b>d</b> <u class=\"x\">e</u>",
    "a list of boxes and plain items": "- [ ] a\n- b\n  - [x] c\n  - d\n- [x] e",
  };
  for (const [name, markdown] of Object.entries(kept)) {
    it(name, () => expect(save(markdown)).toBe(markdown));
  }
});

describe("reading", () => {
  const first = (markdown: string) => JSON.stringify(asSeen(markdownToDoc(markdown)).firstChild!.toJSON());

  it("inline code keeps the link and the bold around it", () => {
    expect(first("[`x`](u)")).toContain('"link"');
    expect(first("**`x`**")).toContain('"bold"');
  });
  it("an image is described by all of its words", () => {
    expect(first("![a *b* `c` ![d](e)](f.png)")).toContain('"alt":"a b c d"');
  });
  it("an escaped checkbox is not a checkbox", () => {
    expect(first("- \\[ ] a")).toContain('"bulletList"');
  });
  it("bold beside Chinese punctuation is bold, in the editor and on a published page", () => {
    expect(first("**注意：**世界")).toContain('"bold"');
    expect(markdownToHtml("**注意：**世界")).toContain("<strong>注意：</strong>世界");
  });
  it("a published page breaks a cell's line at <br>, and keeps footnotes", () => {
    expect(markdownToHtml("| a |\n|---|\n| x<br>y |")).toMatch(/x<br>\s*y/);
    expect(markdownToHtml("a <br> b")).toContain("&lt;br&gt;");
    expect(markdownToHtml("[^1]: https://e.com")).toContain("[^1]:");
  });
  it("a list that mixes boxes and plain items shows the boxes", () => {
    const kinds: string[] = [];
    markdownToDoc("- [ ] a\n- b\n\nafter").forEach((n) => kinds.push(n.type.name));
    expect(kinds).toEqual(["taskList", "bulletList", "paragraph"]);
  });
  it("a published page draws the boxes of a to-do list", () => {
    const html = markdownToHtml("- [ ] a\n- [x] **b**\n- c\n- \\[ ] d");
    expect(html).toContain('<li class="task-item"><input type="checkbox" disabled> a</li>');
    expect(html).toContain('<li class="task-item"><input type="checkbox" disabled checked> <strong>b</strong></li>');
    expect(html).toContain("<li>c</li>");
    expect(html).toContain("<li>[ ] d</li>");
  });
  it("a published page links addresses, not file names", () => {
    expect(markdownToHtml("README.md main.py setup.sh")).not.toContain("<a");
    expect(markdownToHtml("(www.e.com/a) x@e.com")).toContain('(<a href="http://www.e.com/a">www.e.com/a</a>) <a href="mailto:x@e.com">');
    expect(markdownToHtml("https://e.com/a.")).toContain('<a href="https://e.com/a">https://e.com/a</a>.');
  });
  it("a mention with an escape in its name is one mention", () => {
    const doc = markdownToDoc("[@a\\_b](agent:1)");
    expect(doc.firstChild!.childCount).toBe(1);
    expect(doc.firstChild!.firstChild!.attrs.label).toBe("a_b");
  });
  it("an underline is one in the editor, on a published page and in a card, and only words in an excerpt", () => {
    expect(first("a <U>b</U>")).toContain('"underline"');
    expect(markdownToHtml("a <u>b *c*</u> <b>d</b>")).toContain("a <u>b <em>c</em></u> &lt;b&gt;d&lt;/b&gt;");
    expect(new Function(`${VIEW_LIB_JS}; return renderInline("<u>b</u> <b>d</b>")`)()).toBe("<u>b</u> &lt;b&gt;d&lt;/b&gt;");
    expect(excerpt("a <u>b</u> c")).toBe("a b c");
    expect(docExcerpt("a <u>b</u> c")).toBe("a b c");
  });
  it("an underline inside an underline is one underline", () => {
    expect(save("<u>a <u>b</u> c</u>")).toBe("<u>a b c</u>");
  });
  it("many tags without a pair do not take long", () => {
    const start = performance.now();
    markdownToDoc("<u>".repeat(5000));
    expect(performance.now() - start).toBeLessThan(2000);
  });
  it("a paragraph wrapped at other words is not a change to what it says", () => {
    expect(changedBlocks("one two\nthree\n", "one\ntwo three\n")).toEqual([]);
  });
});

describe("writing what the editor can hold and markdown cannot", () => {
  it("the longer mark goes outside", () => {
    expect(write(p(text("a", "bold", "italic"), text(" b", "italic")))).toBe("***a** b*");
  });
  it("marks that overlap are closed and opened again, never on a space", () => {
    expect(write(p(text("a ", "bold"), text("b", "bold", "italic"), text(" c", "italic")))).toBe("**a *b*** *c*");
  });
  it("underline goes outside a mark as long as it, which could not close beside its tag", () => {
    expect(write(p(text("x"), text("a", "bold", "underline"), text("y")))).toBe("x<u>**a**</u>y");
  });
  it("a break in a heading is a space", () => {
    expect(write({ type: "heading", attrs: { level: 1 }, content: [text("a"), { type: "hardBreak" }, text("b")] })).toBe("# a b");
    expect(save("a\nb\n===")).toBe("# a b");
  });
  it("paragraphs in a table cell become lines of it", () => {
    const cell = { type: "tableHeader", content: [p(text("a")), p(text("b"))] };
    expect(write({ type: "table", content: [{ type: "tableRow", content: [cell] }] })).toBe("| a<br>b |\n| --- |");
  });
  it("an address with a space, or half a pair of brackets, still ends where it should", () => {
    const link = (href: string) => write(p({ type: "text", text: "a", marks: [{ type: "link", attrs: { href } }] }));
    expect(link("my file.md")).toBe("[a](<my file.md>)");
    expect(link("a)b")).toBe("[a](a\\)b)");
  });
  it("a fence whose language has a backtick uses tildes", () => {
    expect(save("~~~ a`b\nx\n~~~~\n")).toBe("~~~ a`b\nx\n~~~");
  });
  it("a line break is dropped when the words after it would start a list", () => {
    const wrap = { type: "text", text: " ", marks: [{ type: "asWritten", attrs: { text: " ", source: "\n" } }] };
    expect(write(p(text("a"), wrap, text("- b")))).toBe("a - b");
    expect(write(p(text("a"), wrap))).toBe("a ");
  });
});
