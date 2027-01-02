import { describe, expect, it } from "vitest";
import { refsIn } from "../src/asset-refs";
import { pdfDocument, pdfFileOf } from "../src/docs/pdf-file";

describe("a document that is a PDF", () => {
  it.each(["assets/Report.pdf", "assets/Report (1).pdf", "assets/50% #2? a's \"b\".pdf", "assets/季度计划.PDF"])("names its file, wherever it is filed: %s", (path) => {
    const doc = pdfDocument(path, "# Title\n\nText.");
    expect(pdfFileOf(doc)).toBe(`/${path}`);
    expect(refsIn("Team/Plans/Report.pdf.md", doc)).toEqual([path]);
  });

  it("is no document that only speaks of one", () => {
    for (const text of ["pdf_file: /assets/a.pdf", "[a](assets/a.pdf)", "---\npdf_file: a.pdf\n---\n", "---\npdf_file: /assets/a.png\n---\n", "---\ntitle: pdf_file\n---\n"]) {
      expect(pdfFileOf(text)).toBeNull();
    }
  });
});
