import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

// /contact is where a person, a search engine or an app directory goes to
// reach us. ChatGPT's plugin manifest needs it: its `supportURL` must be an
// https page, and a mailto link is refused. What matters: the page names the
// address, the issue tracker and the docs, and every place that lists the
// site's pages links to it.

vi.mock("@/components/site-header", () => ({ SiteHeader: () => <header>site header</header> }));
vi.mock("@/lib/supabase/server", () => ({ getCurrentUser: async () => null }));
vi.mock("@markbase/docs/server", () => ({ listPublishedDocs: async () => [], dreamsOnFor: async () => false }));
vi.mock("@/lib/latest-release", () => ({ latestMacVersion: async () => null }));
vi.mock("@/components/stay-in-touch", () => ({ StayInTouchForm: () => null }));
vi.mock("next/font/local", () => ({ default: () => ({ className: "font", variable: "font" }) }));

describe("the contact page", () => {
  it("gives the address, the issue tracker and the docs, between the site header and footer", async () => {
    const { default: ContactPage, metadata } = await import("@/app/contact/page");
    const html = renderToStaticMarkup(<ContactPage />);
    expect(html).toContain("site header");
    expect(html).toContain("<footer");
    expect(html.indexOf("hello@markbase.so")).toBeLessThan(html.indexOf("<footer"));
    expect(html).toContain("hello@markbase.so");
    expect(html).toContain("https://github.com/Markbase-Team/Markbase/issues");
    expect(html).toMatch(/\/docs/);
    expect(html).toContain("Security");
    expect(metadata.title).toBe("Contact — Markbase");
  });
});

describe("links to it", () => {
  it("are in the site footer, ahead of the legal pages", async () => {
    const { SiteFooter } = await import("@/components/site-footer");
    const html = renderToStaticMarkup(<SiteFooter />);
    expect(html.indexOf('href="/contact"')).toBeGreaterThan(-1);
    expect(html.indexOf('href="/contact"')).toBeLessThan(html.indexOf('href="/privacy-policy"'));
  });

  it("are the landing page's Contact us button and footer link, instead of mailto links", async () => {
    const { MarkbaseLanding } = await import("@/app/markbase-landing");
    const html = renderToStaticMarkup(await MarkbaseLanding());
    expect(html).toMatch(/href="\/contact"[^>]*>\s*Contact us/);
    expect(html).toMatch(/href="\/contact"[^>]*>Contact</);
    // The address itself stays at the bottom, as a mailto link.
    expect(html.match(/href="mailto:hello@markbase.so"/g)).toHaveLength(1);
  });

  it("are in the sitemap and in llms.txt", async () => {
    const { default: sitemap } = await import("@/app/sitemap");
    expect((await sitemap()).map((e) => e.url)).toContain("https://markbase.so/contact");
    const { GET } = await import("@/app/llms.txt/route");
    expect(await GET().text()).toContain("- [Contact](https://markbase.so/contact)");
  });
});

describe("the ChatGPT plugin manifest", () => {
  it("sends support to the contact page, as an https URL", async () => {
    const { readFileSync } = await import("node:fs");
    const manifest: { extensions: { "com.openai": { interface: { supportURL: string } } } } = JSON.parse(
      readFileSync(new URL("../../../chatgpt-plugin/plugin.json", import.meta.url), "utf8")
    );
    expect(manifest.extensions["com.openai"].interface.supportURL).toBe("https://markbase.so/contact");
  });
});
