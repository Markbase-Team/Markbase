"use client";

import Script from "next/script";
import { useEffect, useSyncExternalStore } from "react";
import { DOWNLOAD_PAGE, MAC_DOWNLOAD_URL } from "@markbase/shared/downloads";
import { isMacDownload, reportMacDownload } from "@markbase/shared/analytics/ga";
import { shouldTrackThisPage } from "@/lib/analytics-hosts";

interface GtagGlobals {
  dataLayer?: IArguments[];
  gtag?: (...args: (string | Date)[]) => void;
}

/** Set up gtag's queue, so events reported before gtag.js has loaded are kept. */
function startGtag(id: string): void {
  const w = window as Window & GtagGlobals;
  const dataLayer = (w.dataLayer ??= []);
  w.gtag ??= function gtag() {
    // gtag.js reads the arguments object itself, not an array of them.
    // eslint-disable-next-line prefer-rest-params
    dataLayer.push(arguments);
  };
  w.gtag("js", new Date());
  w.gtag("config", id);
}

/** Where the page runs does not change while it is open. */
const noSubscription = () => () => {};

/**
 * A click on any link to the Mac app, wherever on the site it is. The site's
 * buttons lead to the page that starts the download, and count here, where
 * the button's text is known; that page's own start is not reported again.
 */
function onClick(event: MouseEvent): void {
  const link = event.target instanceof Element ? event.target.closest("a") : null;
  if (!link) return;
  if (isMacDownload(link.href)) reportMacDownload(link.href, link.textContent);
  else if (link.origin === window.location.origin && link.pathname === DOWNLOAD_PAGE) reportMacDownload(MAC_DOWNLOAD_URL, link.textContent);
}

/**
 * Google Analytics (gtag.js), only for visitors to markbase.so
 * (lib/analytics-hosts.ts), and the one event only the page sees:
 * file_download. The server reports sign_up and connect_agent
 * (@markbase/server/analytics/ga), against the visitor this sets up.
 */
export function GoogleAnalytics({ id }: { id: string }) {
  // Where the page runs is known only in the browser; the server renders none.
  const track = useSyncExternalStore(noSubscription, shouldTrackThisPage, () => false);
  // lazyOnload (not afterInteractive) so the ~160KB script loads during
  // browser idle and does not compete with the LCP hero image for early
  // bandwidth. The queue below keeps every event until it has.
  useEffect(() => {
    if (!track) return;
    startGtag(id);
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [id, track]);
  if (!track) return null;
  return <Script src={`https://www.googletagmanager.com/gtag/js?id=${id}`} strategy="lazyOnload" />;
}
