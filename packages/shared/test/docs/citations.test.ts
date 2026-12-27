import { describe, expect, it } from "vitest";
import { citationQuotesAt, citationTitle, isCitationTarget } from "../../src/docs/citations";

// What makes a link a citation: Markdream's `[title](doc): "quote"`, read from
// the text right after the link.

describe("citationQuotesAt", () => {
  it("reads one quote, with or without the colon", () => {
    expect(citationQuotesAt(': "eval host: H200" and more')).toEqual({ length: 19, quotes: ["eval host: H200"] });
    expect(citationQuotesAt(' "a"')).toEqual({ length: 4, quotes: ["a"] });
  });

  it("reads further quotes after a comma or a space", () => {
    const text = ': "one", "two" "three". Then prose.';
    const found = citationQuotesAt(text)!;
    expect(found.quotes).toEqual(["one", "two", "three"]);
    expect(text.slice(found.length)).toBe(". Then prose.");
  });

  it("is not a citation without a closed quote right after the link", () => {
    expect(citationQuotesAt(" says the doc")).toBeNull();
    expect(citationQuotesAt(': "never closed')).toBeNull();
    expect(citationQuotesAt(': "broken\nline"')).toBeNull();
    expect(citationQuotesAt("")).toBeNull();
  });
});

describe("isCitationTarget", () => {
  it("is a path or a document id in the vault", () => {
    expect(isCitationTarget("infra/gpus.md")).toBe(true);
    expect(isCitationTarget("d32193d0-9768-4570-a5d6-6c522ce6ed51")).toBe(true);
  });

  it("is never a web page, another scheme, an anchor or nothing", () => {
    for (const href of ["https://example.com", "mailto:a@b.c", "file:///x", "#heading", "", "  "]) expect(isCitationTarget(href)).toBe(false);
  });
});

describe("citationTitle", () => {
  it("puts each quote in quotation marks, one per line", () => {
    expect(citationTitle(["one", "two"])).toBe("“one”\n“two”");
  });
});
