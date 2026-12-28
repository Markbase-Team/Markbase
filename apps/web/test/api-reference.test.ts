import { describe, expect, it } from "vitest";
import { ALL_ENDPOINTS } from "@markbase/shared/docs/endpoints";
import { DOCS_MARKDOWN } from "@/generated/docs-pages";
import { API_CALLS, API_SECTIONS, NOT_IN_REFERENCE, apiReference } from "../scripts/api-reference";

// The public API reference is written from the endpoints, so a new call has to
// be placed on the page, or left out on purpose.
describe("the API reference", () => {
  const listed = API_SECTIONS.flatMap((s) => Object.keys(s.calls));

  it("has every call a key can make, once, or says it leaves it out", () => {
    const callable = ALL_ENDPOINTS.filter((e) => !e.humanOnly).map((e) => e.id);
    expect([...listed, ...NOT_IN_REFERENCE].sort()).toEqual([...callable].sort());
  });

  it("says nothing of dreams while they are not on for everyone", () => {
    for (const page of ["api", "api-reference"]) expect(DOCS_MARKDOWN[page]).not.toMatch(/dream/i);
  });

  it("stands in the page's own markdown, with each call's path", () => {
    expect(DOCS_MARKDOWN["api-reference"]).not.toContain(API_CALLS);
    expect(DOCS_MARKDOWN["api-reference"]).toContain("POST /docs/:id/edits");
    expect(DOCS_MARKDOWN["api-reference"]).toContain("| **quote** |");
  });

  it("names another call by its path, not by an agent's tool", () => {
    expect(apiReference()).not.toMatch(/\b(docs|me)_[a-z]/);
  });
});
