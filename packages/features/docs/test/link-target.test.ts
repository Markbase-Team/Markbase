import { describe, expect, it } from "vitest";
import { linkTarget } from "../src/ui/link-target";

// The same links, read on the website and in the desktop app, whose pages are
// at markbase://app while the documents live on the site.
const SITE = "https://markbase.so";
const DOC = `${SITE}/dashboard/documents/d2`;

describe.each([
  ["the website", `${SITE}/dashboard/documents/d1?vault=v1`],
  ["the desktop app", "markbase://app/dashboard/documents/d1?vault=v1"],
])("linkTarget on %s", (_name, page) => {
  const target = (href: string) => linkTarget(href, page, SITE);

  it("opens a document's link in Markbase, full or as a path", () => {
    expect(target(DOC)).toEqual({ kind: "document", target: "/dashboard/documents/d2", url: DOC });
    expect(target(`${DOC}?vault=v2`)).toMatchObject({ kind: "document", target: "/dashboard/documents/d2" });
    expect(target("/dashboard/documents/d2")).toEqual({ kind: "document", target: "/dashboard/documents/d2", url: null });
  });

  it("reads a relative link as a reference into the vault", () => {
    const ref = (href: string) => (target(href) as { target: string }).target;
    expect(ref("learning/my%20notes.md")).toBe("dashboard/documents/learning/my notes.md");
    expect(ref("/learning/notes.md")).toBe("learning/notes.md");
    expect(ref("100%.md")).toBe("100%.md");
  });

  it("leaves everything else to the host", () => {
    for (const href of ["https://example.com/dashboard/documents/d2", `${SITE}/p/a-page`, "mailto:a@example.com", "file:///Users/me/a.pdf", "//example.com/x"]) {
      expect(target(href)).toEqual({ kind: "outside" });
    }
  });
});

it("cannot tell a document's full link before the instance is known", () => {
  expect(linkTarget(DOC, "markbase://app/dashboard/documents/d1", null)).toEqual({ kind: "outside" });
});
