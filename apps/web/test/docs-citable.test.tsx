import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { DOCS_UPDATED } from "@/generated/docs-pages";
import { BLOG_POSTS } from "@/lib/blog";
import { DocsBody } from "@/components/docs/docs-body";
import { docsApiMarkdown, docsDateLabel, docsMarkdownDocument, docsPageData, docsUpdated, docsUrl } from "@/lib/docs-cite";
import { docsPage, docsPages } from "@/lib/docs-nav";
import { SITE_DEFINITION } from "@/lib/seo";

// What a docs page gives a crawler or an AI answer: when it last changed,
// structured data that says what it is, and the page as markdown at a plain
// address. The blog had all three; the docs had none.

vi.mock("next/font/local", () => ({ default: () => ({ className: "font", variable: "font" }) }));

const SLUG = "vaults";

function graph(html: string): Record<string, unknown>[] {
  const data = html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)?.[1] ?? "{}";
  return JSON.parse(data)["@graph"];
}

describe("dates", () => {
  it("exist for every docs page, as a day that has happened", () => {
    const today = new Date().toISOString().slice(0, 10);
    for (const { slug } of docsPages()) {
      const date = docsUpdated(slug);
      expect(date, slug).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(date! <= today, slug).toBe(true);
    }
    expect(Object.keys(DOCS_UPDATED).sort()).toEqual(docsPages().map((p) => p.slug).sort());
    expect(docsUpdated("no-such-page")).toBeNull();
  });

  it("read as a day", () => {
    expect(docsDateLabel("2026-12-09")).toBe("9 Dec 2026");
  });
});

describe("structured data", () => {
  it("is a dated TechArticle by Markbase, under /docs", () => {
    const found = docsPage(SLUG)!;
    const data = docsPageData(found);
    const [article, crumbs] = data["@graph"] as Record<string, unknown>[];
    expect(article).toMatchObject({
      "@type": "TechArticle",
      headline: found.page.title,
      url: docsUrl(SLUG),
      articleSection: found.page.section,
      dateModified: `${docsUpdated(SLUG)}T00:00:00Z`,
      author: { "@type": "Organization", name: "Markbase" },
      about: { "@type": "SoftwareApplication", name: "Markbase" },
    });
    expect(crumbs).toMatchObject({
      "@type": "BreadcrumbList",
      itemListElement: [
        { position: 1, name: "Docs", item: "https://markbase.so/docs" },
        { position: 2, name: found.page.title, item: docsUrl(SLUG) },
      ],
    });
  });

  it("leaves the date out for a page not dated yet", () => {
    const found = { ...docsPage(SLUG)!, page: { ...docsPage(SLUG)!.page, slug: "not-dated" } };
    const [article] = docsPageData(found)["@graph"] as Record<string, unknown>[];
    expect(article).not.toHaveProperty("dateModified");
    expect(docsMarkdownDocument(found)).toContain(`Markbase docs: https://markbase.so/docs/not-dated. ${SITE_DEFINITION}`);
  });

  it("is on the page, with the date and the markdown link", async () => {
    const { default: DocsPageView } = await import("@/app/docs/[slug]/page");
    const html = renderToStaticMarkup(await DocsPageView({ params: Promise.resolve({ slug: SLUG }) }));
    const [article] = graph(html);
    expect(article["@type"]).toBe("TechArticle");
    expect(html).toContain(`<time dateTime="${docsUpdated(SLUG)}">${docsDateLabel(docsUpdated(SLUG)!)}</time>`);
    expect(html).toContain(`href="/docs/${SLUG}.md"`);
  });

  it("advertises the markdown twin in the page's metadata", async () => {
    const { generateMetadata } = await import("@/app/docs/[slug]/page");
    const metadata = await generateMetadata({ params: Promise.resolve({ slug: SLUG }) });
    expect(metadata.alternates).toEqual({ canonical: `/docs/${SLUG}`, types: { "text/markdown": `/docs/${SLUG}.md` } });
    expect(await generateMetadata({ params: Promise.resolve({ slug: "no-such-page" }) })).toEqual({});
  });
});

describe("the markdown twin", () => {
  it("is the page's markdown with a footer saying where it came from and what Markbase is", async () => {
    const { GET, generateStaticParams } = await import("@/app/docs/[slug]/markdown/route");
    expect(generateStaticParams()).toContainEqual({ slug: SLUG });
    const res = await GET(new Request("http://localhost"), { params: Promise.resolve({ slug: SLUG }) });
    expect(res.headers.get("Content-Type")).toBe("text/markdown; charset=utf-8");
    const text = await res.text();
    // As it was written, but for the links to other docs pages, which are whole addresses here.
    const written = docsPage(SLUG)!.markdown.trim().replaceAll("](/docs/quick-start", "](https://markbase.so/docs/quick-start.md");
    expect(text.startsWith(written)).toBe(true);
    expect(text).toContain(`\n\n---\n\n_Markbase docs: ${docsUrl(SLUG)}, updated ${docsUpdated(SLUG)}. ${SITE_DEFINITION}_\n`);
    const missing = await GET(new Request("http://localhost"), { params: Promise.resolve({ slug: "no-such-page" }) });
    expect(missing.status).toBe(404);
  });
});

describe("llms-full.txt", () => {
  it("holds every docs page and every blog post, and llms.txt points at it", async () => {
    const { GET } = await import("@/app/llms-full.txt/route");
    const res = GET();
    expect(res.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
    const text = await res.text();
    expect(text.startsWith("# Markbase: the docs and the blog in full\n\n> ")).toBe(true);
    for (const { slug } of docsPages()) expect(text).toContain(`Markbase docs: ${docsUrl(slug)}`);
    for (const post of BLOG_POSTS) expect(text).toContain(`# ${post.title}\n`);
    const llms = await import("@/app/llms.txt/route");
    expect(await llms.GET().text()).toContain("https://markbase.so/llms-full.txt");
  });
});

describe("copying the docs for an agent", () => {
  it("gives whole addresses to the other pages' markdown", () => {
    const text = docsMarkdownDocument(docsPage("api")!);
    expect(text).toContain("](https://markbase.so/docs/api-reference.md)");
    expect(text).not.toContain("](/docs/");
  });

  it("puts the API's guide and its calls in one text", () => {
    const text = docsApiMarkdown();
    expect(text).toContain("# Use the API");
    expect(text).toContain("`POST /docs/:id/edits`");
    expect(text).not.toContain("# Vaults\n\nA vault is a set");
  });

  it("offers a page to copy, and the whole API on the API's pages", () => {
    const html = (api?: string) => renderToStaticMarkup(<DocsBody markdown="# A" api={api} section="API" updated={null} markdownHref="/docs/a.md">x</DocsBody>);
    expect(html()).toContain("Copy for agents");
    expect(html()).not.toContain("Copy all API docs");
    expect(html("# A and B")).toContain("Copy all API docs");
  });
});
