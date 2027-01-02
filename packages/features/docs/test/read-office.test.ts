// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { File as NodeFile } from "node:buffer";
import { join } from "node:path";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it, vi } from "vitest";
import { importedText, officeKind, readOfficeFile } from "../src/ui/read-office";

// Three files as Word, PowerPoint and a PDF writer leave them: lists made by
// style, a slide whose bullets its layout gives, a table, a picture, a chart.
// The PDF is read by pdf.js in a worker, which a browser has and this does not.

const FILES = join(__dirname, "files");
const bytes = (name: string) => new Uint8Array(readFileSync(join(FILES, name)));
const file = (name: string, data: Uint8Array) => new NodeFile([data], name) as unknown as File;
const sample = (name: string) => file(name, bytes(name));

/** The sample with one of its parts changed. */
function changed(name: string, part: string, change: (xml: string) => string): File {
  const parts = unzipSync(bytes(name));
  parts[part] = strToU8(change(strFromU8(parts[part])));
  return file(name, zipSync(parts));
}

describe("a Word document", () => {
  it("becomes markdown, with the lists its styles make", async () => {
    const { markdown, pictures, unshown } = await readOfficeFile(sample("Launch plan.docx"));
    expect(markdown.startsWith("# Launch plan\n")).toBe(true);
    expect(markdown).toContain("Ship the **import** feature by *March* with a_snake_name");
    expect(markdown).toContain("- First goal\n- Second goal\n  - Nested goal\n\n1. Step one\n2. Step two\n");
    expect(markdown).toContain("| Ads | $100 | Ann |");
    expect(markdown).toContain("![](image1.png)");
    expect(pictures.map((p) => [p.name, p.data.type])).toEqual([["image1.png", "image/png"]]);
    expect(unshown).toBe(0);
  });

  it("keeps a numbered heading a heading", async () => {
    const numbered = changed("Launch plan.docx", "word/styles.xml", (xml) =>
      xml.replace(/(<w:style [^>]*w:styleId="Heading1"[\s\S]*?<w:pPr>)/, '$1<w:numPr><w:numId w:val="1"/></w:numPr>')
    );
    expect((await readOfficeFile(numbered)).markdown).toContain("\n# Goals\n");
  });
});

describe("a PowerPoint deck", () => {
  it("becomes one document, its slides under their titles", async () => {
    const { markdown } = await readOfficeFile(sample("Q1 review.pptx"));
    expect(markdown.match(/^#+ .*/gm)).toEqual(["# Q1 review", "## Highlights", "## Numbers", "## Growth"]);
    expect(markdown).not.toMatch(/^---$/m);
    expect(markdown).toContain("- Revenue up 20%\n  - Mostly EU\n- Churn down\n");
    expect(markdown).toContain("> **Note:** Mention the EU launch.");
    expect(markdown).toContain("| Mar | 60 |");
  });

  it("leaves text plain where the slide's layout says it has no bullets", async () => {
    const plain = changed("Q1 review.pptx", "ppt/slides/slide2.xml", (xml) => xml.replace(/<a:lstStyle\/>(?![\s\S]*<a:lstStyle)/, "<a:lstStyle><a:lvl1pPr><a:buNone/></a:lvl1pPr></a:lstStyle>"));
    const { markdown } = await readOfficeFile(plain);
    expect(markdown).not.toContain("- Revenue up 20%");
    expect(markdown).toContain("- Mostly EU");
  });
});

describe("a file that cannot be read", () => {
  it.each([
    ["Old.doc", "Old.doc is in an older format. Save it as .docx and import that."],
    ["Old.PPT", "Old.PPT is in an older format. Save it as .pptx and import that."],
    ["Notes.txt", "Notes.txt is not a PDF, Word or PowerPoint file."],
    ["Broken.docx", "Broken.docx could not be read. It may be damaged."],
  ])("%s", async (name, why) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(readOfficeFile(file(name, strToU8("nothing in it")))).rejects.toThrow(why);
  });

  it("knows a kind by the end of the name", () => {
    expect([officeKind("a.b.PDF"), officeKind("x.pptx"), officeKind("x.docx.zip")]).toEqual(["pdf", "pptx", null]);
  });
});

describe("the document's text", () => {
  const read = { markdown: "# Plan\n\nHello ![](image1.png)\n\n![](image2.png)\n" };

  it("names the pictures where they are in the vault, and the file it came from under the title", () => {
    const text = importedText(read, new Map([["image1.png", "assets/Plan 1.png"]]), { name: "Plan [v2].docx", path: "assets/Plan [v2].docx" });
    expect(text).toBe("# Plan\n\nImported from [Plan \\[v2\\].docx](<assets/Plan [v2].docx>).\n\nHello ![](<assets/Plan 1.png>)\n");
  });

  it("starts with the file it came from when it has no title", () => {
    expect(importedText({ markdown: "Hello\n" }, new Map(), { name: "a.pdf", path: "assets/a.pdf" })).toBe("Imported from [a.pdf](<assets/a.pdf>).\n\nHello\n");
  });
});
