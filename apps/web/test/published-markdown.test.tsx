import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { SITE_DEFINITION, SITE_HEADLINE } from "@/lib/seo";

// A published document is a page that mentions Markbase, one per document
// anyone publishes. Its credit says what Markbase is in the words every other
// surface uses, and /p/<slug>.md serves the document as markdown for a
// crawler or an agent, with the same credit as a footer.

const tabs = [
  { id: "t1", title: "Launch plan", content: "# Launch plan\n\nShip on Monday." },
  { id: "t2", title: "Risks", content: "# Risks\n\nNone known." },
];
const published = { tabs, publishedAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-10T00:00:00Z", ownerId: "owner-1" };

vi.mock("@markbase/docs/server", () => ({
  getPublishedTabs: async (slug: string) => (slug === "launch-plan-abc" ? published : null),
  getUserDisplay: async () => ({ name: "Jessie" }),
  // The page's images: pointed at /p/<slug>/asset (tested in the docs package).
  publicImageMarkdown: (slug: string, t: { content: string }) => t.content.replace("assets/", `/p/${slug}/asset?path=assets/`),
  publishedAssetUrl: async (slug: string, path: string) =>
    slug === "launch-plan-abc" && path === "assets/a.gif" ? "https://store/a?token=t" : null,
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

describe("/p/<slug>/asset", () => {
  const get = async (slug: string, query: string) => {
    const { GET } = await import("@/app/p/[slug]/asset/route");
    return GET(new Request(`http://localhost/p/${slug}/asset${query}`), { params: Promise.resolve({ slug }) });
  };

  it("redirects a referenced image to a freshly signed URL, cached well inside its life", async () => {
    const res = await get("launch-plan-abc", "?path=assets%2Fa.gif");
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe("https://store/a?token=t");
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=0, s-maxage=300");
  });

  it("is a 404 for a file the page does not show, or with no path", async () => {
    expect((await get("launch-plan-abc", "?path=assets%2Fprivate.png")).status).toBe(404);
    expect((await get("launch-plan-abc", "")).status).toBe(404);
  });
});
