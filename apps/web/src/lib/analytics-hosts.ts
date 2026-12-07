import { isDesktopApp, isDesktopUserAgent } from "@markbase/shared/host";

// Which visits Google Analytics hears about: only visitors to the public site.
// The dev server, a self-hosted copy and the desktop app would otherwise land
// in the same reports (a localhost:3003 referrer did, in November 2026).

/** The hosts whose visits are reported. */
export const TRACKED_HOSTS = ["markbase.so", "www.markbase.so"];

/** Whether a page at `href` reports to Google Analytics; `desktop` says it runs in the desktop app. */
export function shouldTrack(href: string, desktop: boolean): boolean {
  return TRACKED_HOSTS.includes(new URL(href).hostname) && !desktop;
}

/** Whether the page this browser is showing reports to Google Analytics. */
export function shouldTrackThisPage(): boolean {
  const desktop = isDesktopApp() || isDesktopUserAgent(window.navigator.userAgent);
  return shouldTrack(window.location.href, desktop);
}
