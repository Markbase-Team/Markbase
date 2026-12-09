import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { SITE_CATEGORY, SITE_DESCRIPTION, SITE_HEADLINE, SITE_TAGLINE } from "@/lib/seo";

// What Markbase says it is, in three lengths, and the surfaces that say it.
// The landing leads with the headline and the tagline under it; the footer
// repeats the tagline on every page; the one-sentence description is what
// search engines, structured data and AI crawlers read. All of them come from
// @/lib/seo, so the site cannot describe itself two ways.

vi.mock("@/components/site-header", () => ({ SiteHeader: () => <header>site header</header> }));
vi.mock("@markbase/docs/server", () => ({ listPublishedDocs: async () => [] }));
vi.mock("@/lib/latest-release", () => ({ latestMacVersion: async () => null }));
vi.mock("@/components/stay-in-touch", () => ({ StayInTouchForm: () => null }));
vi.mock("next/font/local", () => ({ default: () => ({ className: "font", variable: "font" }) }));

describe("the three lines", () => {
  it("say automate, up to date, and who writes the docs", () => {
    expect(SITE_HEADLINE).toBe("Automate your institutional knowledge");
    expect(SITE_TAGLINE).toMatch(/up-to-date docs/);
    expect(SITE_TAGLINE).toMatch(/your team and your agents/);
    expect(SITE_DESCRIPTION).toMatch(/^Markbase /);
    expect(SITE_DESCRIPTION.length).toBeLessThanOrEqual(160);
    for (const line of [SITE_HEADLINE, SITE_TAGLINE, SITE_DESCRIPTION]) expect(line).not.toMatch(/—|--/);
  });
});

describe("the landing page", () => {
  it("leads with the headline, the tagline under it, and describes itself to search with the description", async () => {
    const { MarkbaseLanding } = await import("@/app/markbase-landing");
    const html = renderToStaticMarkup(await MarkbaseLanding());
    expect(html).toMatch(new RegExp(`<h1[^>]*>${SITE_HEADLINE}</h1>\\s*<p[^>]*>${SITE_TAGLINE}</p>`));
    const data = html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)?.[1] ?? "";
    expect(data).toContain(JSON.stringify(SITE_DESCRIPTION));
    // The app's longer description opens with the same sentence.
    expect(data).toContain(JSON.stringify(`${SITE_DESCRIPTION} The documents`).slice(0, -1));
  });
});

describe("every page", () => {
  it("carries the tagline in the footer and the description in its metadata", async () => {
    const { SiteFooter } = await import("@/components/site-footer");
    expect(renderToStaticMarkup(<SiteFooter />)).toContain(`>${SITE_TAGLINE}<`);
    const { metadata } = await import("@/app/layout");
    expect(metadata.description).toBe(SITE_DESCRIPTION);
  });

  it("titles the home page with the category and describes it with the description", async () => {
    vi.doMock("next/headers", () => ({ headers: async () => new Headers({ host: "markbase.so" }) }));
    vi.doMock("@/lib/supabase/server", () => ({ getCurrentUser: async () => null }));
    const { generateMetadata } = await import("@/app/page");
    const metadata = await generateMetadata();
    // The category, not the headline: in a results list of products called
    // Markbase it is the line that says which one this is, and it stays put.
    expect(metadata.title).toBe(`Markbase — ${SITE_CATEGORY}`);
    expect(SITE_CATEGORY).toMatch(/markdown/i);
    expect(SITE_CATEGORY).toMatch(/agents/);
    expect(`Markbase — ${SITE_CATEGORY}`.length).toBeLessThanOrEqual(65);
    expect(metadata.description).toBe(`${SITE_DESCRIPTION} Open source and free.`);
    expect((metadata.description as string).length).toBeLessThanOrEqual(160);
  });

  it("opens llms.txt with the description", async () => {
    const { GET } = await import("@/app/llms.txt/route");
    expect(await GET().text()).toMatch(new RegExp(`^# Markbase\\n\\n> ${SITE_DESCRIPTION.replace(/[.]/g, "\\.")} `));
  });
});
