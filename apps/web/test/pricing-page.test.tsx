import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { FREE_LIMITS } from "@markbase/shared/limits";
import { DREAMED_A_MONTH, planComparison, TEAM_MIN_PEOPLE } from "@markbase/shared/pricing";

// /pricing is where a person at the free limit is sent. What matters: it shows
// the limits the server holds people to, both plans have a way to get them, and
// every place that lists the site's pages links to it.

let user: { id: string } | null = null;
/** The account dreams are on for, or "everyone". */
let dreamer: string | null = null;
beforeEach(() => {
  user = null;
  dreamer = null;
});
vi.mock("@/lib/supabase/server", () => ({ getCurrentUser: async () => user }));
vi.mock("@markbase/docs/server", () => ({
  listPublishedDocs: async () => [],
  dreamsOnFor: async (id: string) => dreamer === "everyone" || dreamer === id,
  dreamPrice: () => ({ credit: 25 }),
}));
vi.mock("@/lib/latest-release", () => ({ latestMacVersion: async () => null }));
vi.mock("@/components/stay-in-touch", () => ({ StayInTouchForm: () => null }));
vi.mock("next/font/local", () => ({ default: () => ({ className: "font", variable: "font" }) }));

async function pricingHtml(): Promise<string> {
  const { default: PricingPage } = await import("@/app/pricing/page");
  return renderToStaticMarkup(await PricingPage());
}

describe("the pricing page", () => {
  it("shows Free with the limits the server keeps, and Platform at $4 a month", async () => {
    const html = await pricingHtml();
    expect(html).toContain(`${FREE_LIMITS.documents} documents`);
    expect(html).toContain("500 MB of images and files");
    expect(html).toContain("$0");
    expect(html).toMatch(/\$4<\/span><span[^>]*>\/month/);
    for (const item of ["Unlimited documents", "Unlimited images and files", "Files up to 25 MB each"]) expect(html).toContain(item);
  });

  it("starts the free plan at sign-up, and asks for the paid one by email", async () => {
    const html = await pricingHtml();
    expect(html).toMatch(/href="\/signup"[^>]*>Get started/);
    expect(html).toMatch(/href="mailto:hello@markbase\.so\?subject=Markbase%20Platform%20plan"[^>]*>Contact us/);
  });

  it("says nothing of dreams, or the plans with them, to someone without dreams", async () => {
    dreamer = "u1";
    user = { id: "u2" };
    expect(await pricingHtml()).not.toMatch(/dream|\bPro\b|per person|credit/i);
  });
});

describe("the pricing page with dreams on", () => {
  it.each([
    ["the account they are on for", "u1", { id: "u1" }],
    ["everyone, signed out too, once they are on for all", "everyone", null],
  ])("shows four plans to %s, and sets them against each other", async (_who, on, signedIn) => {
    dreamer = on;
    user = signedIn;
    const html = await pricingHtml();
    const names = ["Free", "Platform", "Pro", "Team"];
    expect([...html.matchAll(/<h3[^>]*>([^<]*)/g)].map((m) => m[1])).toEqual(expect.arrayContaining(names));
    expect([...html.matchAll(/<th scope="col"[^>]*>([^<]*)/g)].map((m) => m[1])).toEqual(names);
    expect(html).toContain("$25 of dreams to try");
    expect(html).toContain(`${DREAMED_A_MONTH.pro} dreamed docs a month`);
    expect(html).toMatch(/\$15<\/span><span[^>]*>\/month/);
    expect(html).toMatch(/\$20<\/span><span[^>]*>\/person\/month/);
    expect(html).toContain(`Team vaults, from ${TEAM_MIN_PEOPLE} people`);
    expect(html).toContain("subject=Markbase%20Team%20plan");
    // A team vault has no view-only role yet, so the plan does not promise one.
    expect(html).not.toMatch(/free viewers/i);
  });

  it("has a cell for every plan in each row of the comparison", () => {
    for (const { cells } of planComparison(25)) expect(cells).toHaveLength(4);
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

describe("the editor", () => {
  it("is called WYSIWYG on the landing page and in the free plan", async () => {
    const { MarkbaseLanding } = await import("@/app/markbase-landing");
    expect(renderToStaticMarkup(await MarkbaseLanding())).toContain("You write in a WYSIWYG editor.");
    expect(await pricingHtml()).toContain("WYSIWYG markdown editor");
  });
});

describe("what the landing page calls free", () => {
  it("is the documents the free plan holds, and not Markbase as a whole", async () => {
    const { MarkbaseLanding } = await import("@/app/markbase-landing");
    const text = renderToStaticMarkup(await MarkbaseLanding()).replace(/<[^>]*>/g, "");
    expect(text).toContain(`${FREE_LIMITS.documents} documents free`);
    expect(text).toContain(`Your first ${FREE_LIMITS.documents} documents are free.`);
    expect(text).not.toMatch(/free to (use|start)/i);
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
