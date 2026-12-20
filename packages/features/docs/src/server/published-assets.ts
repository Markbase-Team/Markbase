import { refsIn, resolveRef } from "@markbase/shared/asset-refs";
import { isExternalRef, rewriteImageRefs } from "@markbase/shared/docs";
import { getAssetByPath, signAssetUrl } from "./assets";
import { getPublishedTabs, type PublishedTab } from "./publish";

// Images on a published page.
//
// The markdown says `![d](assets/d.png)`, a path in the owner's vault. Rendered
// as it is, the public page asked its own origin for `/p/assets/d.png` and every
// image was broken. A signed storage URL baked into the HTML would not do
// either: it expires in an hour, and the page is cached far longer than that.
//
// So the page points each image at `/p/<slug>/asset?path=…`, which signs a URL
// when it is asked and redirects to it. It serves only a file the published
// text references: the slug is public, and the rest of the vault is not.

/** Where the public page fetches the vault file at `path`. */
export function publishedAssetHref(slug: string, path: string): string {
  return `/p/${encodeURIComponent(slug)}/asset?path=${encodeURIComponent(path)}`;
}

/** A tab's markdown with each vault image pointed at the public asset route. */
export function publicImageMarkdown(slug: string, tab: Pick<PublishedTab, "content" | "path">): string {
  return rewriteImageRefs(tab.content, (target) => {
    if (isExternalRef(target)) return null;
    const path = resolveRef(tab.path ?? "untitled.md", target);
    return path ? publishedAssetHref(slug, path) : null;
  });
}

/**
 * A short-lived URL for a file a published document shows, or null when the
 * slug is not published, the text does not reference `path`, or there is no
 * such file.
 */
export async function publishedAssetUrl(slug: string, path: string): Promise<string | null> {
  const data = await getPublishedTabs(slug);
  if (!data) return null;
  const tab = data.tabs.find((t) => t.vaultId && refsIn(t.path ?? "untitled.md", t.content).includes(path));
  if (!tab?.vaultId) return null;
  const asset = await getAssetByPath(tab.vaultId, path);
  return asset ? signAssetUrl(asset.vault_id, asset.sha256) : null;
}
