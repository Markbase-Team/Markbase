import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { FREE_LIMITS } from "@markbase/shared/limits";

// /pricing is where a person at the free limit is sent. What matters: it shows
// the limits the server holds people to, both plans have a way to get them, and
// every place that lists the site's pages links to it.

vi.mock("@markbase/docs/server", () => ({ listPublishedDocs: async () => [] }));
vi.mock("@/lib/latest-release", () => ({ latestMacVersion: async () => null }));
vi.mock("@/components/stay-in-touch", () => ({ StayInTouchForm: () => null }));
vi.mock("next/font/local", () => ({ default: () => ({ className: "font", variable: "font" }) }));

async function pricingHtml(): Promise<string> {
  const { default: PricingPage } = await import("@/app/pricing/page");
  return renderToStaticMarkup(<PricingPage />);
}

describe("the pricing page", () => {
  it("shows Free with the limits the server keeps, and Platform at $4 a month", async () => {
    const html = await pricingHtml();
    expect(html).toContain(`Up to ${FREE_LIMITS.documents} documents`);
    expect(html).toContain("500 MB of images and files");
    expect(html).toContain("$0");
    expect(html).toMatch(/\$4<\/span><span[^>]*>a month/);
    expect(html).toContain(`More than ${FREE_LIMITS.documents} documents`);
  });

  it("starts the free plan at sign-in, and asks for the paid one by email", async () => {
    const html = await pricingHtml();
    expect(html).toMatch(/href="\/login"[^>]*>Get started/);
    expect(html).toMatch(/href="mailto:hello@markbase\.so\?subject=Markbase%20Platform%20plan"[^>]*>Contact us/);
  });

  it("says nothing of dreams or plans that nobody can have yet", async () => {
    expect(await pricingHtml()).not.toMatch(/dream|\bPro\b|per person|credit/i);
  });
});

describe("the landing page", () => {
  it("shows the same plans in a section of its own, where its bar's Pricing link goes", async () => {
    const { MarkbaseLanding } = await import("@/app/markbase-landing");
    const html = renderToStaticMarkup(await MarkbaseLanding());
    expect(html).toContain('href="/#pricing"');
    const section = html.match(/<section id="pricing".*?Questions about the plans/)?.[0] ?? "";
    const plans = (from: string) => [...from.matchAll(/<h3[^>]*>[^<]*<\/h3>.*?<\/ul>/g)].map((m) => m[0]);
    expect(plans(section)).toHaveLength(2);
    expect(plans(section)).toEqual(plans(await pricingHtml()));
  });
});

describe("links to it", () => {
  it("are in the header, the footer and the landing page", async () => {
    const { SiteHeader } = await import("@/components/site-header");
    const { SiteFooter } = await import("@/components/site-footer");
    const { MarkbaseLanding } = await import("@/app/markbase-landing");
    expect(renderToStaticMarkup(<SiteHeader />)).toContain('href="/pricing"');
    expect(renderToStaticMarkup(<SiteFooter />)).toContain('href="/pricing"');
    // Under its own plans, and in the footer.
    expect(renderToStaticMarkup(await MarkbaseLanding()).match(/href="\/pricing"/g)).toHaveLength(2);
  });

  it("are in the sitemap, llms.txt and the landing's structured data", async () => {
    const { default: sitemap } = await import("@/app/sitemap");
    expect((await sitemap()).map((e) => e.url)).toContain("https://markbase.so/pricing");
    const { GET } = await import("@/app/llms.txt/route");
    expect(await GET().text()).toContain("https://markbase.so/pricing");
    const { MarkbaseLanding } = await import("@/app/markbase-landing");
    const html = renderToStaticMarkup(await MarkbaseLanding());
    expect(html).toContain('"name":"Platform","price":"4","priceCurrency":"USD"');
  });
});
