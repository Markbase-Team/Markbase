import { docsMarkdownDocument } from "@/lib/docs-cite";
import { docsPage, docsPages } from "@/lib/docs-nav";

// GET /docs/<slug>.md (rewritten here in next.config.ts): the page as
// markdown, the way /blog/<slug>.md serves a post. Shown in the browser, not
// downloaded; the page's <link rel="alternate" type="text/markdown"> points here.

export function generateStaticParams() {
  return docsPages().map((p) => ({ slug: p.slug }));
}

export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const found = docsPage((await params).slug);
  if (!found) return new Response("Not found", { status: 404 });
  return new Response(docsMarkdownDocument(found), {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Cache-Control": "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400",
    },
  });
}
