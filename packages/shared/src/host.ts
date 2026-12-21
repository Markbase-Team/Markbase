/**
 * Where this code is running — the ONE place that answers "is this the
 * Markbase desktop app?". Nothing else in the repo may work it out for itself
 * (packages/shared/test/package-boundary.test.ts fails on a local check).
 *
 * There are two different questions, and each has one function:
 *
 * - `isDesktopApp()` — "am I a page the desktop app renders itself?" (the
 *   documents surface, the viewer, at markbase://app). The desktop shell says
 *   so at startup with `declareDesktopApp()` (apps/app/src/renderer/shell.ts),
 *   the same way a shell configures the api client. Nothing is sniffed, so
 *   another Electron app — or our own window showing a web page — is never
 *   taken for it.
 *
 * - `isDesktopUserAgent(ua)` — "is this web page (or request) inside the
 *   desktop app's window?" The app's window also shows the website's sign-in
 *   pages, and only the user agent reaches those (and the server). The app
 *   names itself in it (`MarkbaseDesktop/<version>`, set in apps/app/src/main.ts).
 *
 * Why not just test for "Electron/" in the user agent: every Electron app
 * carries it (Slack, VS Code, a wrapper around a browser), so it says "some
 * Electron", not "Markbase". Electron's own guidance is to detect the API your
 * preload exposed through contextBridge, which is what `declareDesktopApp`
 * stands in for here: packages may not read the preload's bridge themselves.
 */

/** The token the desktop app adds to its user agent. */
export const DESKTOP_UA_TOKEN = "MarkbaseDesktop";

const DESKTOP_UA = new RegExp(`\\b${DESKTOP_UA_TOKEN}/`);
// Desktop builds before 2.2.1 do not add the token, and their sign-in still
// has to hand Google to the system browser. Remove once those have updated
// themselves (auto-update ships in 2.2.1).
const LEGACY_DESKTOP_UA = /\bElectron\//;

let desktopApp = false;

/** Called once by the desktop shell before its page renders. */
export function declareDesktopApp(): void {
  desktopApp = true;
}

/** True on a page the Markbase desktop app renders itself. */
export function isDesktopApp(): boolean {
  return desktopApp;
}

/** True when a page or request comes from inside the Markbase desktop app's window. */
export function isDesktopUserAgent(ua: string | null | undefined): boolean {
  if (!ua) return false;
  return DESKTOP_UA.test(ua) || LEGACY_DESKTOP_UA.test(ua);
}

// A phone's browser: iPhone, Android's mobile browsers (Android tablets leave
// out "Mobile"), and Windows Phone. An iPad asks for the desktop site and
// names itself a Mac, so it counts as a computer, which it can act as.
const PHONE_UA = /\biPhone\b|\biPod\b|\bAndroid\b.*\bMobile\b|\bWindows Phone\b/;

/** True when a page or request comes from a phone's browser, whatever the window's width. */
export function isPhoneUserAgent(ua: string | null | undefined): boolean {
  if (!ua) return false;
  return PHONE_UA.test(ua);
}
