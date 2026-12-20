import { publishedAssetUrl } from "@markbase/docs/server";

export const runtime = "nodejs";

// GET /p/:slug/asset?path=assets/d.png — an image on a published page. Signs a
// URL for it now and redirects there, so the page's HTML can be cached for as
// long as it likes while the storage URL stays short-lived. Only a file the
// published text references is served.
export async function GET(
  req: Request,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params;
  const path = new URL(req.url).searchParams.get("path");
  const url = path ? await publishedAssetUrl(slug, path) : null;
  if (!url) return new Response("Not found", { status: 404 });
  return new Response(null, {
    status: 302,
    headers: {
      Location: url,
      // Well inside the signed URL's hour, so a cached redirect never points
      // at an expired link.
      "Cache-Control": "public, max-age=0, s-maxage=300",
    },
  });
}
