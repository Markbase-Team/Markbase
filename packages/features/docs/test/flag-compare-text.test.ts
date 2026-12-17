// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import type { FlagView } from "@markbase/shared/docs";
import { flagToCompare, markPassage, quoteProbe, sidesOf } from "../src/ui/flag-compare-text";

// Side by side: which passage is this document's and which the other's, which
// flag is shown first, and finding a quoted passage on the drawn page.

const flag = (over: Partial<FlagView>): FlagView => ({ id: "f1", vault_id: "v1", kind: "conflict", status: "open", how: "", found_at: "2026-12-07T10:00:00", evidence: [], ...over });
const CONFLICT = flag({
  evidence: [
    { doc_id: "d1", title: "Pricing", role: "side", quote: "Pro is $29." },
    { doc_id: "d2", title: "Launch", role: "side", quote: "Pro is $39." },
  ],
});
const OUTDATED = flag({
  id: "f2",
  kind: "outdated",
  evidence: [
    { doc_id: "d1", title: "Pricing", role: "outdated", quote: "Trials last 7 days." },
    { doc_id: "d4", title: "Trial", role: "cause", quote: "Trials last 14 days." },
  ],
});
const UNCHECKED = flag({ id: "f3", kind: "unchecked", evidence: [{ doc_id: "d1", title: "Pricing", role: "subject", quote: null }] });
const GONE = flag({ id: "f4", evidence: [{ doc_id: "d1", title: "Pricing", role: "side", quote: "x" }, { doc_id: null, title: "", role: "side", quote: "y" }] });

describe("sidesOf", () => {
  it("tells this document's passage from the other's", () => {
    expect(sidesOf(OUTDATED, "d1")).toEqual({ mine: OUTDATED.evidence[0], theirs: OUTDATED.evidence[1] });
    expect(sidesOf(OUTDATED, "d4")).toEqual({ mine: OUTDATED.evidence[1], theirs: OUTDATED.evidence[0] });
  });

  it("has no other side for an unchecked flag, or one whose other document is gone", () => {
    expect(sidesOf(UNCHECKED, "d1")).toEqual({ mine: null, theirs: null });
    expect(sidesOf(GONE, "d1").theirs).toBeNull();
  });
});

describe("flagToCompare", () => {
  it("shows the worst flag that names another document first", () => {
    expect(flagToCompare([UNCHECKED, OUTDATED, CONFLICT], "d1", null)?.id).toBe("f1");
  });

  it("shows the one asked for while it can be shown", () => {
    expect(flagToCompare([OUTDATED, CONFLICT], "d1", "f2")?.id).toBe("f2");
    expect(flagToCompare([OUTDATED, CONFLICT], "d1", "f3")?.id).toBe("f1");
  });

  it("has nothing to show when no flag names another document", () => {
    expect(flagToCompare([UNCHECKED, GONE], "d1", null)).toBeNull();
  });
});

describe("quoteProbe", () => {
  it("takes the marks off and keeps a link's words", () => {
    expect(quoteProbe("Secrets are **committed** to `central-hub/secrets/`, see [the layout](#layout)")).toBe("Secrets are committed to central-hub/secrets/, see the layout");
  });

  it("drops list and heading markers", () => {
    expect(quoteProbe("# central-hub/secrets/ — NOT committed")).toBe("central-hub/secrets/ — NOT committed");
    expect(quoteProbe("- **`cloudflare.env`** — tokens")).toBe("cloudflare.env — tokens");
  });

  it("keeps the longest piece of a table row or of several lines", () => {
    expect(quoteProbe("| `404` | Resource not found, or a cancel that is not yours. |")).toBe("Resource not found, or a cancel that is not yours.");
    expect(quoteProbe("Shared URLs are always\nthe canonical one")).toBe("Shared URLs are always");
  });

  it("is empty for a quote of nothing but marks", () => {
    expect(quoteProbe("**")).toBe("");
  });
});

describe("markPassage", () => {
  const page = (html: string) => {
    const root = document.createElement("div");
    root.innerHTML = html;
    return root;
  };

  it("marks a passage that runs across bold and code, whatever its case and spacing", () => {
    const root = page("<p>Hub secrets live in <strong><code>central-hub/secrets/</code></strong>   and are <strong>committed</strong> here.</p>");
    const mark = markPassage(root, "secrets live in **`central-hub/secrets/`** and are **Committed**");
    expect(mark?.textContent).toBe("secrets live in central-hub/secrets/   and are committed");
    expect(root.querySelector("mark.flag-compare-mark")).toBe(mark);
    expect(root.textContent).toBe("Hub secrets live in central-hub/secrets/   and are committed here.");
  });

  it("skips the page's leading spaces", () => {
    const root = page("  <p>  One   two</p>");
    expect(markPassage(root, "one two")?.textContent).toBe("One   two");
  });

  it("finds nothing when the passage is not there, or the quote is only marks", () => {
    const root = page("<p>Something else.</p>");
    expect(markPassage(root, "Secrets are committed")).toBeNull();
    expect(markPassage(root, "**")).toBeNull();
    expect(root.querySelector("mark")).toBeNull();
  });
});
