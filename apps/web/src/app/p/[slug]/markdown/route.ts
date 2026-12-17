import { getPublishedTabs } from "@markbase/docs/server";
import { combineTabMarkdown } from "@markbase/shared/docs";
import { SITE_DEFINITION } from "@/lib/seo";

export const runtime = "nodejs";
// Match the published page's ISR window.
export const revalidate = 300;

// GET /p/<slug>.md (rewritten here in next.config.ts): a published document as
// markdown, shown in the browser for a crawler or an agent, with a footer that
// says where it was published. The download link (/p/<slug>/download) stays
// the bare file.
export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const data = await getPublishedTabs(slug);
  if (!data) return new Response("Not found", { status: 404 });
  const base = process.env.APP_URL ?? "https://markbase.so";
  const markdown = combineTabMarkdown(data.tabs.map((t) => t.content)).trim();
  return new Response(`${markdown}\n\n---\n\n_Published with Markbase: ${base}/p/${slug}. ${SITE_DEFINITION}_\n`, {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Cache-Control": "public, max-age=0, s-maxage=300, stale-while-revalidate=86400",
    },
  });
}
