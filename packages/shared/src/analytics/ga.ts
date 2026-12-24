import { MAC_DOWNLOAD_URL, RELEASES_REPO } from "../downloads";

// Google Analytics events: the few moments the marketing reports need to tie
// to a channel. gtag.js runs only where the web app's <GoogleAnalytics> loaded
// it (markbase.so, outside the desktop app); anywhere else `gaEvent` does
// nothing, so a caller never asks where it runs.
//
// A sign-up and an agent connecting are not reported here: the server reports
// them (@markbase/server/analytics/ga), where an ad blocker cannot lose them.
// The page reports only what happens in the page, such as a download.

/** The Google Analytics property markbase.so reports to, for the page and the server alike. */
export const GA_MEASUREMENT_ID = "G-0BYMHHF3LY";

/** Event parameters: short strings. */
export type GaParams = Record<string, string>;

interface GtagGlobal {
  gtag?: (command: "event", name: string, params: GaParams) => void;
}

/** Report an event to Google Analytics, where it is loaded; nothing anywhere else. */
export function gaEvent(name: string, params: GaParams = {}): void {
  (globalThis as typeof globalThis & GtagGlobal).gtag?.("event", name, params);
}

/** Whether a link downloads the Mac app: the permalink, or a build on the releases page. */
export function isMacDownload(href: string | null | undefined): boolean {
  if (!href) return false;
  return href === MAC_DOWNLOAD_URL || (href.startsWith(`https://github.com/${RELEASES_REPO}/releases/`) && href.endsWith(".dmg"));
}

/** Report a download of the Mac app (GA's recommended file_download event). */
export function reportMacDownload(href: string, linkText: string | null): void {
  gaEvent("file_download", {
    file_extension: "dmg",
    file_name: href.slice(href.lastIndexOf("/") + 1),
    link_url: href,
    link_text: (linkText ?? "").trim(),
  });
}
