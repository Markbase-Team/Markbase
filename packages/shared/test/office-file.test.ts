import { describe, expect, it } from "vitest";
import { refsIn } from "../src/asset-refs";
import { fileDocument, fileKindNamed, fileOf, withFileText } from "../src/docs/office-file";

describe("a document that is a file", () => {
  it.each([
    ["pdf", "assets/Report.pdf"],
    ["pdf", "assets/Report (1).pdf"],
    ["pdf", "assets/50% #2? a's \"b\".pdf"],
    ["pdf", "assets/季度计划.PDF"],
    ["docx", "assets/Plan [v2].docx"],
    ["pptx", "Knowledge/assets/Q1 review.pptx"],
  ] as const)("names its file, wherever it is filed: %s %s", (kind, path) => {
    const doc = fileDocument(kind, path, "# Title\n\nText.");
    expect(fileOf(doc)).toEqual({ kind, path: `/${path}` });
    expect(refsIn("Team/Plans/Report.md", doc)).toEqual([path]);
  });

  it("is no document that only speaks of one", () => {
    for (const text of ["pdf_file: /assets/a.pdf", "[a](assets/a.pdf)", "---\npdf_file: a.pdf\n---\n", "---\nword_file: /assets/a.pdf\n---\n", "---\ntitle: pdf_file\n---\n"]) {
      expect(fileOf(text)).toBeNull();
    }
  });

  it("takes the file's new text and keeps what its front matter says", () => {
    const doc = '---\nword_file: "/assets/a.docx"\nstatus: draft\n---\n\nOld.\n';
    expect(withFileText(doc, "New.\n\n---\n\nEnd.")).toBe('---\nword_file: "/assets/a.docx"\nstatus: draft\n---\n\nNew.\n\n---\n\nEnd.\n');
    expect(withFileText(doc, "Old.")).toBe(doc);
  });

  it("is known by its name until its text is here", () => {
    expect(["Report.PDF", "Plans/a.docx.md", "deck.pptx", "a.docx.zip", "Notes", null].map(fileKindNamed)).toEqual(["pdf", "docx", "pptx", null, null, null]);
  });
});
