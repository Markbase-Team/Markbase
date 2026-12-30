import { describe, expect, it } from "vitest";
import { addComment, commentHighlightRanges, createDoc, listCommentThreads, markdownToDoc, offsetForShownQuote, shownRangeIn, type DocJSON } from "../../src/docs";

const SAID = "We've included five sample documents in the repository to illustrate the problem.";
const author = { name: "Ada", userId: "u1" };

describe("a comment on words as the page shows them", () => {
  it.each([
    ["plain", SAID],
    ["bold", SAID.replace("five sample documents", "**five sample documents**")],
    ["a link", SAID.replace("the repository", "[the repository](https://example.com/a)")],
    ["a wrapped line", SAID.replace("in the", "in\nthe")],
    ["a wrapped line in a quote", `> ${SAID.replace("in the", "in\n> the")}`],
    ["an escape", SAID.replace("'", "\\'")],
    ["an entity", SAID.replace("'", "&#39;")],
    ["code", SAID.replace("repository", "`repository`")],
  ])("is placed and highlighted: %s", (_name, line) => {
    const source = `# Title\n\nBefore it.\n\n${line}\n\nAfter it.\n`;
    const doc = createDoc(source);
    const at = offsetForShownQuote(source, SAID)!;
    expect(at).not.toBeNull();
    addComment(doc, { ...at, body: "这部分是不是需要我添加?", author });
    const page = markdownToDoc(source);
    const [range] = commentHighlightRanges(listCommentThreads(doc), page.toJSON() as DocJSON);
    expect(page.textBetween(range!.from, range!.to, " ")).toBe(SAID);
  });

  it.each([
    ["starting inside bold", "a **big plan** for us", "plan for us"],
    ["ending inside a link", "see [the full plan](x.md) now", "see the full"],
    ["two paragraphs", "One here.\n\nTwo here.", "here. Two"],
    ["two items", "- one\n- **two**", "one two"],
    ["boxes", "- [ ] one\n- [x] two", "one two"],
    ["table cells", "| a | b |\n| --- | --- |\n| c | d |", "b c"],
    ["a literal star", "**2** * 3 is six", "2 * 3 is"],
  ])("finds the same words again: %s", (_name, source, shown) => {
    const at = offsetForShownQuote(source, shown)!;
    expect(at).not.toBeNull();
    const doc = markdownToDoc(source);
    const range = shownRangeIn(doc, source.slice(at.from, at.to))!;
    expect(range).not.toBeNull();
    expect(doc.textBetween(range.from, range.to, " ")).toBe(shown);
  });

  it("is not placed on words that are not there", () => {
    expect(offsetForShownQuote("the **quick** fox", "the slow fox")).toBeNull();
    expect(offsetForShownQuote("another day", "an other")).toBeNull();
    expect(offsetForShownQuote("text", "  ")).toBeNull();
  });
});
