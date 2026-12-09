import { MAC_DOWNLOAD_URL, RELEASES_REPO } from "../downloads";

// Google Analytics events: the few moments the marketing reports need to tie
// to a channel (a sign-up, a download). gtag.js runs only where the web app's
// <GoogleAnalytics> loaded it (markbase.so, outside the desktop app); anywhere
// else `gaEvent` does nothing, so a caller never asks where it runs.
//
// A sign-up is recorded on the server (the sign-in callback, an email
// sign-up's report), where gtag is not. The server leaves the method in a
// short-lived cookie the page can read, and the page reports it and clears it.

/** The cookie that carries a sign-up to the page, holding its method ("google", "email"). */
export const GA_SIGN_UP_COOKIE = "mb_ga_sign_up";

/** How long the cookie waits for a page on markbase.so to report it. */
export const GA_SIGN_UP_MAX_AGE = 60 * 60 * 24;

/** Event parameters: short strings. */
export type GaParams = Record<string, string>;

/** What gtag takes with an event: its parameters, and how to hear it was sent. */
export type GaEventParams = Record<string, string | number | (() => void)>;

interface GtagGlobal {
  gtag?: (command: "event", name: string, params: GaEventParams) => void;
}

/** Report an event to Google Analytics, where it is loaded; nothing anywhere else. */
export function gaEvent(name: string, params: GaParams = {}): void {
  (globalThis as typeof globalThis & GtagGlobal).gtag?.("event", name, params);
}

/**
 * Report an event and settle once gtag.js has sent it, or after `timeoutMs`
 * when it has not (still loading, blocked, or not on this page). For a page
 * about to leave on its own: an event still queued when it goes is lost.
 */
export function gaEventSent(name: string, params: GaParams, timeoutMs: number): Promise<void> {
  const gtag = (globalThis as typeof globalThis & GtagGlobal).gtag;
  if (!gtag) return Promise.resolve();
  return new Promise((resolve) => {
    setTimeout(resolve, timeoutMs);
    gtag("event", name, { ...params, event_callback: () => resolve(), event_timeout: timeoutMs });
  });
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

/** The sign-up method a document.cookie string carries; null when there is none. */
export function signUpMethodIn(cookie: string): string | null {
  for (const part of cookie.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === GA_SIGN_UP_COOKIE) return decodeURIComponent(rest.join("=")) || null;
  }
  return null;
}

/** How an agent got its key: approving a connector (Claude, ChatGPT…) or making one in the dashboard. */
export type AgentConnectVia = "connector" | "api_key";

/**
 * Report an agent connected to the account (connect_agent): the moment
 * Markbase becomes useful. Reported from the page where the person did it,
 * since a connector's approval goes straight on to the AI app's site. `agent`
 * is the connector's registered name; a dashboard key has none.
 */
export function reportAgentConnect(via: AgentConnectVia, agent?: string): void {
  gaEvent("connect_agent", agent ? { via, agent: agent.slice(0, 40) } : { via });
}
