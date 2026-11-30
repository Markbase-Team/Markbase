import { headers } from "next/headers";
import { isDesktopUserAgent } from "@markbase/shared/host";

/**
 * Is this request from the desktop app's own window?
 *
 * The app loads the instance's sign-in and sign-up pages in its window, and a
 * few things only make sense there — the instance switcher, say, which moves
 * the APP, not the browser. The app names itself in its user agent
 * (isDesktopUserAgent, @markbase/shared/host); a browser never carries it.
 */
export async function inDesktopApp(): Promise<boolean> {
  return isDesktopUserAgent((await headers()).get("user-agent"));
}
