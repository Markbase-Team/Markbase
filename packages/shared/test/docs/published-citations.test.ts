import { describe, expect, it } from "vitest";
import { markdownToHtml } from "../../src/docs/html";

// A citation on a published page is drawn as in the editor: the link a chip
// with the quote as its title, the quote wrapped to be hidden. Everything
// after the quote stays as written.

describe("citations on a published page", () => {
  it("makes the link a chip and hides the quote behind it", () => {
    const html = markdownToHtml('- Eval host is an H200. [GPU machines](infra/gpus.md): "eval host: H200"\n');
    expect(html).toContain('<a href="infra/gpus.md" class="citation-chip" title="“eval host: H200”">GPU machines</a>');
    expect(html).toMatch(/<span class="citation-quote">: .eval host: H200.<\/span>/);
  });

  it("hides every quote of a citation, and keeps the prose after it", () => {
    const html = markdownToHtml('Two lines. [Ops](ops.md): "one", "two" and the rest.\n');
    expect(html).toContain('title="“one”\n“two”"');
    expect(html).toMatch(/<span class="citation-quote">: .one., .two.<\/span> and the rest\./);
  });

  it("finds a quote that spans formatting", () => {
    const html = markdownToHtml('Spare cards. [KL](kl.md): "**32 free B300**, until September" next\n');
    expect(html).toMatch(/<span class="citation-quote">: .<strong>32 free B300<\/strong>, until September.<\/span> next/);
  });

  it("leaves a link to a web page, and a link with no quote, as links", () => {
    const html = markdownToHtml('[Site](https://example.com): "not a citation" and [notes](notes.md) alone.\n');
    expect(html).not.toContain("class=\"citation");
  });

  it("leaves a citation whose quote closes inside code as it is written", () => {
    const html = markdownToHtml('[Doc](doc.md): "starts `ends" here`\n');
    expect(html).not.toContain("class=\"citation");
  });

  it("finds a quote with an escaped character in it", () => {
    const html = markdownToHtml('Odd. [Doc](doc.md): "a \\* b" after\n');
    expect(html).toMatch(/<span class="citation-quote">: .a \* b.<\/span> after/);
  });

  it("finds a citation in a paragraph with line breaks before and after it", () => {
    const html = markdownToHtml('First line\nsecond [Doc](doc.md): "q" then\nthird line\n');
    expect(html).toMatch(/<span class="citation-quote">: .q.<\/span> then\nthird line/);
  });
});
