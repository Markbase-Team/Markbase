import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

// The landing page shows the directories that list Markbase, each badge
// linking to our page there. The badge image is a copy in public/, so the
// page loads nothing from the directory's site.

vi.mock("@/components/site-header", () => ({ SiteHeader: () => <header>site header</header> }));
vi.mock("@/lib/supabase/server", () => ({ getCurrentUser: async () => null }));
vi.mock("@markbase/docs/server", () => ({ listPublishedDocs: async () => [], dreamsOnFor: async () => false }));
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

describe("the footer's listings", () => {
  it("links every directory that lists Markbase, Glama among them", async () => {
    const { SiteFooter } = await import("@/components/site-footer");
    const html = renderToStaticMarkup(<SiteFooter />);
    const text = html.replace(/<[^>]+>/g, "");
    expect(text).toContain("Listed on MarkdownList and Glama");
    expect(html).toContain('href="https://markdownlist.com/tools/markbase"');
    // awesome-remote-mcp-servers lists a server only when its site links here.
    expect(html).toContain('href="https://glama.ai/mcp/connectors/so.markbase/markbase"');
  });

  it("joins a list the way a sentence does", async () => {
    const { joinerBefore } = await import("@/lib/listings");
    expect([0, 1, 2].map((i) => joinerBefore(i, 3))).toEqual(["", ", ", " and "]);
  });
});
