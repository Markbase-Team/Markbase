import { DOCS_UPDATED } from "@/generated/docs-pages";
import { API_SECTION, docsDescription, docsPage, docsPages } from "@/lib/docs-nav";
import { SITE_DEFINITION } from "@/lib/seo";

// What makes a docs page citable: its address, when it last changed, the
// structured data that says what it is, and the page as markdown. The blog
// has the same three in @/lib/blog; the docs get them here.

const SITE = "https://markbase.so";

type Found = NonNullable<ReturnType<typeof docsPage>>;

/** The page's address. */
export function docsUrl(slug: string): string {
  return `${SITE}/docs/${slug}`;
}

/** The day the page last changed (YYYY-MM-DD), from content/docs/updated.json; null for a page not dated yet. */
export function docsUpdated(slug: string): string | null {
  return DOCS_UPDATED[slug] ?? null;
}

/** A date as the page shows it: "9 Dec 2026". */
export function docsDateLabel(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

const markbase = { "@type": "Organization", "@id": `${SITE}/#organization`, name: "Markbase", url: SITE };

/**
 * What search engines and AI answers read about a docs page: a TechArticle by
 * Markbase about Markbase, dated, and where it sits under /docs.
 */
export function docsPageData(found: Found) {
  const url = docsUrl(found.page.slug);
  const updated = docsUpdated(found.page.slug);
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "TechArticle",
        "@id": `${url}#article`,
        headline: found.page.title,
        description: docsDescription(found.markdown),
        url,
        inLanguage: "en",
        articleSection: found.page.section,
        ...(updated ? { dateModified: `${updated}T00:00:00Z` } : {}),
        author: markbase,
        publisher: markbase,
        mainEntityOfPage: { "@type": "WebPage", "@id": url },
        isPartOf: { "@type": "WebSite", "@id": `${SITE}/#website`, name: "Markbase", url: SITE },
        about: { "@type": "SoftwareApplication", "@id": `${SITE}/#app`, name: "Markbase", url: SITE },
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Docs", item: `${SITE}/docs` },
          { "@type": "ListItem", position: 2, name: found.page.title, item: url },
        ],
      },
    ],
  };
}

/**
 * The page as markdown (GET /docs/<slug>.md): what it was written in, and what
 * an AI crawler reads most reliably, with a footer that says where it came
 * from and what Markbase is. Its links to other docs pages are whole
 * addresses, to their markdown, so an agent it is pasted to can follow them.
 */
export function docsMarkdownDocument(found: Found): string {
  const updated = docsUpdated(found.page.slug);
  const source = `Markbase docs: ${docsUrl(found.page.slug)}${updated ? `, updated ${updated}` : ""}.`;
  const markdown = found.markdown.trim().replace(/\]\(\/docs\/([a-z0-9-]+)/g, (_, slug: string) => `](${docsUrl(slug)}.md`);
  return `${markdown}\n\n---\n\n_${source} ${SITE_DEFINITION}_\n`;
}

/** The API's pages, the guide and the reference, as one text for an agent. */
export function docsApiMarkdown(): string {
  return docsPages()
    .filter((p) => p.section === API_SECTION)
    .flatMap((p) => docsPage(p.slug) ?? [])
    .map(docsMarkdownDocument)
    .join("\n");
}
