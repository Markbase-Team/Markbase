import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

// The landing page shows the directories that list Markbase, each badge
// linking to our page there. The badge image is a copy in public/, so the
// page loads nothing from the directory's site.

vi.mock("@/components/site-header", () => ({ SiteHeader: () => <header>site header</header> }));
vi.mock("@markbase/docs/server", () => ({ listPublishedDocs: async () => [] }));
vi.mock("@/lib/latest-release", () => ({ latestMacVersion: async () => null }));
vi.mock("@/components/stay-in-touch", () => ({ StayInTouchForm: () => null }));
vi.mock("next/font/local", () => ({ default: () => ({ className: "font", variable: "font" }) }));

describe("the MarkdownList badge", () => {
  it("links to Markbase's MarkdownList page, with the badge from public/", async () => {
    const { MarkbaseLanding } = await import("@/app/markbase-landing");
    const html = renderToStaticMarkup(await MarkbaseLanding());
    expect(html).toMatch(/<a href="https:\/\/markdownlist.com\/tools\/markbase"[^>]*><img alt="Listed on MarkdownList"[^>]*src="\/badges\/listed-on-markdownlist.svg"/);
    expect(html).not.toContain("markdownlist.com/badges");
  });

  it("is a plain SVG with nothing that runs or loads", () => {
    const svg = readFileSync(new URL("../public/badges/listed-on-markdownlist.svg", import.meta.url), "utf8");
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).not.toMatch(/<script|\son\w+=|href="https?:/i);
  });
});
