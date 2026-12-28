import { documentIdFromPath, documentIdFromUrl } from "@markbase/shared/document-url";

/** Where a link in a document leads. */
export type LinkTarget =
  /** Something in Markbase: a document's path in the app, or a reference into the vault (`learning/notes.md`). */
  | { kind: "document"; target: string; url: string | null }
  /** Another site, a file on this machine, an email address: the host opens it. */
  | { kind: "outside" };

/**
 * Tell a link to another document from a link out of Markbase.
 *
 * `page` is the address of the page showing the link, and `siteOrigin` the
 * instance its documents live on. In a browser the two agree. In the desktop
 * app the page is `markbase://app`, so a document's full link,
 * `https://markbase.so/dashboard/documents/<id>`, matches only the instance.
 *
 * `url` is the document's full link when the link names it by one, for a
 * page that has nowhere of its own to open it.
 */
export function linkTarget(href: string, page: string, siteOrigin: string | null): LinkTarget {
  try {
    const url = new URL(href, page);
    const path = () => decodeURIComponent(url.pathname).replace(/^\//, "");
    if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(href.trim())) {
      return siteOrigin && documentIdFromUrl(url.href, siteOrigin)
        ? { kind: "document", target: `/${path()}`, url: url.href }
        : { kind: "outside" };
    }
    // Relative: a path into the vault, unless it is a document's own path.
    const own = href.startsWith("/") && documentIdFromPath(url.pathname) !== null;
    return { kind: "document", target: own ? `/${path()}` : path(), url: null };
  } catch {
    return { kind: "document", target: href, url: null }; // not a URL at all: a bare path
  }
}
