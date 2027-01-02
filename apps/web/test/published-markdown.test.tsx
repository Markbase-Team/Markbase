import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { SITE_DEFINITION, SITE_HEADLINE } from "@/lib/seo";

// A published document is a page that mentions Markbase, one per document
// anyone publishes. Its credit says what Markbase is in the words every other
// surface uses, and /p/<slug>.md serves the document as markdown for a
// crawler or an agent, with the same credit as a footer.

const owner = vi.hoisted(() => ({ name: "Jessie" as string | null }));
const tabs = [
  { id: "t1", title: "Launch plan", content: "# Launch plan\n\nShip on Monday." },
  { id: "t2", title: "Risks", content: "# Risks\n\nNone known." },
];
const published = { tabs, publishedAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-10T00:00:00Z", ownerId: "owner-1" };

vi.mock("@markbase/docs/server", () => ({
  getPublishedTabs: async (slug: string) =>
    slug === "launch-plan-abc" ? published : slug === "one-image" ? { ...published, tabs: [{ id: "t9", title: "Pic", content: "![a](assets/a.gif)" }] }
    : slug === "one-video" ? { ...published, tabs: [{ id: "t8", title: "Clip", content: "![x](assets/clip.mp4)" }] }
    : slug === "hostile" ? { ...published, tabs: [{ id: "t6", title: "</script><script>alert(1)</script>", content: "Hi." }] }
    : slug === "linked" ? { ...published, tabs: [{ id: "t7", title: "Launch", content: "See [[pricing]] and [[secret-plan]]." }] }
    : null,
  publishedLinks: async () => (name: string) => (name === "pricing" ? { title: "Pricing and billing", href: "/p/pricing-1" } : null),
  getUserDisplay: async () => owner,
}));
vi.mock("@markbase/docs/ui/tiptap.css", () => ({}));
vi.mock("@markbase/docs/ui/mermaid-diagrams", () => ({ MermaidDiagrams: () => null }));
vi.mock("@markbase/docs/ui/published-tabs", () => ({ PublishedTabs: () => <div>tabs</div> }));

describe("/p/<slug>.md", () => {
  it("is the document as markdown with a Published-with footer", async () => {
    const { GET } = await import("@/app/p/[slug]/markdown/route");
    const res = await GET(new Request("http://localhost"), { params: Promise.resolve({ slug: "launch-plan-abc" }) });
    expect(res.headers.get("Content-Type")).toBe("text/markdown; charset=utf-8");
    const text = await res.text();
    expect(text).toContain("# Launch plan\n\nShip on Monday.");
    expect(text).toContain("# Risks");
    expect(text.endsWith(`\n\n---\n\n_Published with Markbase: https://markbase.so/p/launch-plan-abc. ${SITE_DEFINITION}_\n`)).toBe(true);
    const missing = await GET(new Request("http://localhost"), { params: Promise.resolve({ slug: "nope" }) });
    expect(missing.status).toBe(404);
  });
});

describe("the published page", () => {
  it("credits Markbase with its headline, names the site in its data and advertises the markdown twin", async () => {
    const { default: PublishedDocPage, generateMetadata } = await import("@/app/p/[slug]/page");
    const html = renderToStaticMarkup(await PublishedDocPage({ params: Promise.resolve({ slug: "launch-plan-abc" }) }));
    expect(html).toContain(`>Published with Markbase</a>: ${SITE_HEADLINE}<`);
    const data = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)?.[1] ?? "{}");
    expect(data.isPartOf).toEqual({ "@type": "WebSite", name: "Markbase", url: "https://markbase.so" });
    const metadata = await generateMetadata({ params: Promise.resolve({ slug: "launch-plan-abc" }) });
    expect(metadata.alternates).toEqual({ canonical: "/p/launch-plan-abc", types: { "text/markdown": "/p/launch-plan-abc.md" } });
  });
});

describe("the published page's author", () => {
  const render = async (slug: string, name: string | null) => {
    owner.name = name;
    try {
      const { default: PublishedDocPage } = await import("@/app/p/[slug]/page");
      const html = renderToStaticMarkup(await PublishedDocPage({ params: Promise.resolve({ slug }) }));
      return { html, data: JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)?.[1] ?? "{}") };
    } finally {
      owner.name = "Jessie";
    }
  };

  it("is the owner, by name", async () => {
    const { html, data } = await render("linked", "Ana");
    expect(data.author).toEqual({ "@type": "Person", name: "Ana" });
    expect(html).toContain("Published by Ana");
  });

  it("is left out when the owner has no name, never Markbase", async () => {
    for (const name of [null, ""]) {
      const { html, data } = await render("linked", name);
      expect(data.headline).toBe("Launch");
      expect(data).not.toHaveProperty("author");
      expect(html).not.toContain("Published by");
    }
  });

  it("is not repeated in the footer on Markbase's own pages", async () => {
    const { html, data } = await render("linked", "Markbase");
    expect(data.author).toEqual({ "@type": "Person", name: "Markbase" });
    expect(html).not.toContain("Published by");
  });

  it("sits in data a document's title cannot break out of", async () => {
    const { html, data } = await render("hostile", "Ana");
    expect(data.headline).toBe("</script><script>alert(1)</script>");
    expect(html).not.toContain("<script>alert(1)");
  });
});

describe("the published page's title", () => {
  it("shows above a text that does not open with it", async () => {
    const { default: PublishedDocPage } = await import("@/app/p/[slug]/page");
    const html = renderToStaticMarkup(await PublishedDocPage({ params: Promise.resolve({ slug: "linked" }) }));
    expect(html.match(/<h1[^>]*>.*?<\/h1>/g)).toEqual(['<h1 class="doc-title">Launch</h1>']);
  });
});

describe("the published page's footer", () => {
  it.each([
    ["Jessie", true],
    ["Markbase", false],
    [null, false],
  ])("for an owner named %s, says who published it: %s", async (name, named) => {
    const { default: PublishedDocPage } = await import("@/app/p/[slug]/page");
    owner.name = name;
    const html = renderToStaticMarkup(await PublishedDocPage({ params: Promise.resolve({ slug: "launch-plan-abc" }) }));
    owner.name = "Jessie";
    const footer = html.slice(html.indexOf("<footer"));
    expect(footer.includes("Published by Jessie")).toBe(named);
    expect(footer.match(/Markbase/g)).toHaveLength(1);
    expect(footer).toContain("markbase-logo.png");
  });
});

describe("the published page's links", () => {
  it("opens a page that is published too, by its title, and only names one that is not", async () => {
    const { default: PublishedDocPage } = await import("@/app/p/[slug]/page");
    const html = renderToStaticMarkup(await PublishedDocPage({ params: Promise.resolve({ slug: "linked" }) }));
    expect(html).toContain('See <a href="/p/pricing-1" class="wikilink">Pricing and billing</a> and secret-plan.');
  });
});

describe("the published page's images", () => {
  it("points each vault image at the one route to a document's images", async () => {
    const { default: PublishedDocPage } = await import("@/app/p/[slug]/page");
    const html = renderToStaticMarkup(await PublishedDocPage({ params: Promise.resolve({ slug: "one-image" }) }));
    expect(html).toContain('src="/api/v1/assets?doc=t9&amp;path=assets%2Fa.gif"');
  });
});

describe("the published page's videos", () => {
  it("plays a vault video from the same route", async () => {
    const { default: PublishedDocPage } = await import("@/app/p/[slug]/page");
    const html = renderToStaticMarkup(await PublishedDocPage({ params: Promise.resolve({ slug: "one-video" }) }));
    expect(html).toContain('<video class="doc-video" src="/api/v1/assets?doc=t8&amp;path=assets%2Fclip.mp4" controls');
    expect(html).not.toContain("assets%2Fclip.mp4\" alt");
  });
});
