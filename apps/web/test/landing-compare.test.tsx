import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { BLOG_POSTS } from "@/lib/blog";

// The landing page points a visitor who is weighing Markbase against a tool
// they already use at the comparison posts. It links them, under the agents
// and from one FAQ answer, and never sets competitors out in a table of its
// own. What matters: every link lands on a post that exists.

vi.mock("@/components/site-header", () => ({ SiteHeader: () => <header>site header</header> }));
vi.mock("@markbase/docs/server", () => ({ listPublishedDocs: async () => [] }));
vi.mock("@/lib/latest-release", () => ({ latestMacVersion: async () => null }));
vi.mock("@/components/stay-in-touch", () => ({ StayInTouchForm: () => null }));
vi.mock("next/font/local", () => ({ default: () => ({ className: "font", variable: "font" }) }));

const COMPARISONS = ["/blog/markbase-vs-notion", "/blog/markbase-vs-obsidian", "/blog/markbase-vs-openknowledge"];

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
    for (const href of COMPARISONS) {
      expect(html.slice(strip, html.indexOf("Help and support"))).toContain(`href="${href}"`);
    }
  });

  it("answer the Notion and Obsidian question in the FAQ with links to those two posts", async () => {
    const html = await landing();
    const question = html.indexOf("How is Markbase different from Notion or Obsidian?");
    expect(question).toBeGreaterThan(-1);
    const answer = html.slice(question, html.indexOf("</details>", question));
    expect(answer).toContain("markdown file in a folder");
    expect(answer).toContain('href="/blog/markbase-vs-notion"');
    expect(answer).toContain('href="/blog/markbase-vs-obsidian"');
    expect(answer).not.toContain('href="/blog/markbase-vs-openknowledge"');
  });

  it("all land on a post that exists", () => {
    for (const href of COMPARISONS) {
      expect(BLOG_POSTS.map((p) => `/blog/${p.slug}`), href).toContain(href);
    }
  });

  it("never set competitors out in a table on the landing page", async () => {
    expect(await landing()).not.toContain("<table");
  });
});
