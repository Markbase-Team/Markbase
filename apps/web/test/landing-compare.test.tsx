import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { BLOG_POSTS } from "@/lib/blog";
import { COMPARISONS } from "@/lib/comparisons";

// The landing page points a visitor who is weighing Markbase against a tool
// they already use at the comparison posts. It links them, under the agents,
// from one FAQ answer and in its footer, and the site footer every other page
// ends with carries them too. None of them sets competitors out in a table.
// What matters: every link lands on a post that exists.

vi.mock("@/components/site-header", () => ({ SiteHeader: () => <header>site header</header> }));
vi.mock("@/lib/supabase/server", () => ({ getCurrentUser: async () => null }));
vi.mock("@markbase/docs/server", () => ({ listPublishedDocs: async () => [], dreamsOnFor: async () => false }));
vi.mock("@/lib/latest-release", () => ({ latestMacVersion: async () => null }));
vi.mock("@/components/stay-in-touch", () => ({ StayInTouchForm: () => null }));
vi.mock("next/font/local", () => ({ default: () => ({ className: "font", variable: "font" }) }));

const HREFS = ["/blog/markbase-vs-notion", "/blog/markbase-vs-obsidian", "/blog/markbase-vs-openknowledge"];

/** The markup of the page's footer. */
function footer(html: string): string {
  return html.slice(html.indexOf("<footer"));
}

async function landing(): Promise<string> {
  const { MarkbaseLanding } = await import("@/app/markbase-landing");
  return renderToStaticMarkup(await MarkbaseLanding());
}

describe("the landing page's comparison links", () => {
  it("sit under the agents, one per post, before the FAQ", async () => {
    const html = await landing();
    const strip = html.indexOf("Weighing it against what you use today?");
    expect(strip).toBeGreaterThan(html.indexOf("Works with the agents you already use"));
    expect(strip).toBeLessThan(html.indexOf("Help and support"));
    for (const href of HREFS) {
      expect(html.slice(strip, html.indexOf("Help and support"))).toContain(`href="${href}"`);
    }
  });

  it("answer the Notion and Obsidian question in the FAQ with links to those two posts", async () => {
    const html = await landing();
    // The question is also in the FAQPage structured data at the top of the
    // page; the answer with the links is in the FAQ's own markup.
    const question = html.indexOf("How is Markbase different from Notion or Obsidian?", html.indexOf("<details"));
    expect(question).toBeGreaterThan(-1);
    const answer = html.slice(question, html.indexOf("</details>", question));
    expect(answer).toContain("markdown file in a folder");
    expect(answer).toContain('href="/blog/markbase-vs-notion"');
    expect(answer).toContain('href="/blog/markbase-vs-obsidian"');
    expect(answer).not.toContain('href="/blog/markbase-vs-openknowledge"');
  });

  it("fill a Compare column in the site footer, between Product and Company", async () => {
    const { SiteFooter } = await import("@/components/site-footer");
    const html = renderToStaticMarkup(<SiteFooter />);
    const column = html.indexOf("Compare");
    expect(column).toBeGreaterThan(html.indexOf("Product"));
    expect(column).toBeLessThan(html.indexOf("Company"));
    for (const { name, href } of COMPARISONS) {
      expect(html.slice(column, html.indexOf("Company"))).toContain(`href="${href}">${name}<`);
    }
  });

  it("all land on a post that exists", () => {
    expect(COMPARISONS.map((c) => c.href)).toEqual(HREFS);
    for (const href of HREFS) {
      expect(BLOG_POSTS.map((p) => `/blog/${p.slug}`), href).toContain(href);
    }
  });

  it("never set competitors out in a table on the landing page", async () => {
    expect(await landing()).not.toContain("<table");
  });
});

describe("the site footer", () => {
  it("is the landing page's footer too, with the Stay in touch form and the Mac download in it", async () => {
    const { SiteFooter } = await import("@/components/site-footer");
    const shared = renderToStaticMarkup(<SiteFooter />);
    const html = await landing();
    expect(html.match(/<footer/g)).toHaveLength(1);
    expect(footer(html).startsWith(shared)).toBe(true);
    expect(shared).toContain('id="stay-in-touch"');
    expect(shared).toMatch(/<a class="[^"]*" href="\/download">Mac app<\/a>/);
    expect(shared).toContain('href="/signup">Get started<');
  });
});
