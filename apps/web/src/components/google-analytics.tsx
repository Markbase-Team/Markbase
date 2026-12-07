"use client";

import Script from "next/script";
import { useEffect, useSyncExternalStore } from "react";
import { GA_SIGN_UP_COOKIE, gaEvent, isMacDownload, reportMacDownload, signUpMethodIn, type GaParams } from "@markbase/shared/analytics/ga";
import { shouldTrackThisPage } from "@/lib/analytics-hosts";

interface GtagGlobals {
  dataLayer?: IArguments[];
  gtag?: (...args: (string | Date | GaParams)[]) => void;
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

/** Report a sign-up the server left in the cookie (@markbase/shared/analytics/ga), once. */
export function reportPendingSignUp(): void {
  if (!shouldTrackThisPage()) return;
  const method = signUpMethodIn(document.cookie);
  if (!method) return;
  gaEvent("sign_up", { method });
  document.cookie = `${GA_SIGN_UP_COOKIE}=; path=/; max-age=0`;
}

/** Where the page runs does not change while it is open. */
const noSubscription = () => () => {};

/** A click on any link to the Mac app, wherever on the site it is. */
function onClick(event: MouseEvent): void {
  const link = event.target instanceof Element ? event.target.closest("a") : null;
  if (link && isMacDownload(link.href)) reportMacDownload(link.href, link.textContent);
}

/**
 * Google Analytics (gtag.js), only for visitors to markbase.so
 * (lib/analytics-hosts.ts), with the events its channel reports need:
 * sign_up and file_download.
 */
export function GoogleAnalytics({ id }: { id: string }) {
  // Where the page runs is known only in the browser; the server renders none.
  const track = useSyncExternalStore(noSubscription, shouldTrackThisPage, () => false);
  useEffect(() => {
    if (!track) return;
    startGtag(id);
    reportPendingSignUp();
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [id, track]);
  if (!track) return null;
  // lazyOnload (not afterInteractive) so the ~160KB script loads during
  // browser idle and does not compete with the LCP hero image for early
  // bandwidth. The queue above keeps every event until it has.
  return <Script src={`https://www.googletagmanager.com/gtag/js?id=${id}`} strategy="lazyOnload" />;
}
