"use client";

import Script from "next/script";
import { useEffect, useState, useSyncExternalStore } from "react";
import {
  GA_SIGN_UP_COOKIE,
  gaEventSent,
  isMacDownload,
  reportMacDownload,
  signUpMethodIn,
  type GaEventParams,
} from "@markbase/shared/analytics/ga";
import { shouldTrackThisPage } from "@/lib/analytics-hosts";

interface GtagGlobals {
  dataLayer?: IArguments[];
  gtag?: (...args: (string | Date | GaEventParams)[]) => void;
}

/** How long a page that leaves on its own waits for a sign-up to be sent. */
export const SIGN_UP_SEND_TIMEOUT_MS = 3000;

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

/** The sign-up this page reported, settled once gtag.js has sent it (or given up). */
let signUpReport: Promise<void> = Promise.resolve();

/** Report a sign-up the server left in the cookie (@markbase/shared/analytics/ga), once. */
export function reportPendingSignUp(): void {
  if (!shouldTrackThisPage()) return;
  const method = signUpMethodIn(document.cookie);
  if (!method) return;
  signUpReport = gaEventSent("sign_up", { method }, SIGN_UP_SEND_TIMEOUT_MS);
  document.cookie = `${GA_SIGN_UP_COOKIE}=; path=/; max-age=0`;
}

/**
 * Settles once what this page reported has reached Google Analytics, or
 * after SIGN_UP_SEND_TIMEOUT_MS. A page that navigates away by itself (the
 * desktop sign-in's /cli-auth) waits for it first: gtag.js is still loading
 * then, and an event queued for it is lost with the page.
 */
export async function analyticsSent(): Promise<void> {
  // Let the effects of the render that called this run first, the
  // <GoogleAnalytics> one (which reports the sign-up) among them.
  await new Promise((resolve) => setTimeout(resolve, 0));
  await signUpReport;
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
  // lazyOnload (not afterInteractive) so the ~160KB script loads during
  // browser idle and does not compete with the LCP hero image for early
  // bandwidth. The queue below keeps every event until it has. A page with a
  // sign-up to report loads it at once: it may be about to leave (see
  // analyticsSent).
  // Read once, before the effect below reports the sign-up and clears it.
  const [eager] = useState(() => typeof document !== "undefined" && signUpMethodIn(document.cookie) !== null);
  useEffect(() => {
    if (!track) return;
    startGtag(id);
    reportPendingSignUp();
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [id, track]);
  if (!track) return null;
  return <Script src={`https://www.googletagmanager.com/gtag/js?id=${id}`} strategy={eager ? "afterInteractive" : "lazyOnload"} />;
}
