import { isDesktopApp, isDesktopUserAgent } from "@markbase/shared/host";

// Which visits Google Analytics hears about. Only real visitors to the public
// site count: the team's own browsing, the dev server, a self-hosted copy and
// the desktop app would otherwise land in the same reports (a localhost:3003
// referrer and the team's dashboard pages did, in November 2026).
//
// A browser opts itself out by opening any page with `?internal=1`, which is
// remembered in localStorage; `?internal=0` opts it back in.

/** The hosts whose visits are reported. */
export const TRACKED_HOSTS = ["markbase.so", "www.markbase.so"];

/** The localStorage key that marks this browser as the team's own. */
export const INTERNAL_KEY = "markbase:internal";

export interface AnalyticsDecision {
  /** Load Google Analytics on this page. */
  track: boolean;
  /** What to remember for this browser: "1" opts out, null forgets; undefined leaves it. */
  remember?: "1" | null;
}

/**
 * Whether this page reports to Google Analytics.
 * `stored` is this browser's INTERNAL_KEY value; `desktop` says the page runs in the desktop app.
 */
export function analyticsDecision(href: string, stored: string | null, desktop: boolean): AnalyticsDecision {
  const url = new URL(href);
  const flag = url.searchParams.get("internal");
  const remember = flag === "1" ? "1" : flag === "0" ? null : undefined;
  const internal = remember === undefined ? stored === "1" : remember === "1";
  const track = TRACKED_HOSTS.includes(url.hostname) && !desktop && !internal;
  return remember === undefined ? { track } : { track, remember };
}

/** The decision for the page this browser is showing, remembering an opt-out it asks for. */
export function decideForThisPage(): boolean {
  let stored: string | null = null;
  try {
    stored = window.localStorage.getItem(INTERNAL_KEY);
  } catch {
    // storage blocked: treat as not opted out
  }
  const desktop = isDesktopApp() || isDesktopUserAgent(window.navigator.userAgent);
  const decision = analyticsDecision(window.location.href, stored, desktop);
  if (decision.remember !== undefined) {
    try {
      if (decision.remember) window.localStorage.setItem(INTERNAL_KEY, decision.remember);
      else window.localStorage.removeItem(INTERNAL_KEY);
    } catch {
      // storage blocked: the choice holds for this page only
    }
  }
  return decision.track;
}
