// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://markbase.so/"}
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GA_SIGN_UP_COOKIE } from "@markbase/shared/analytics/ga";
import { MAC_DOWNLOAD_URL } from "@markbase/shared/downloads";

// Google Analytics hears only about visitors to markbase.so (not the dev
// server, a self-hosted copy or the desktop app), and gets the two events its
// channel reports need: sign_up and file_download.

vi.mock("next/script", () => ({
  default: ({ src, strategy }: { src?: string; strategy?: string }) => <script data-testid="gtag" data-src={src} data-strategy={strategy} />,
}));
const { shouldTrack, shouldTrackThisPage } = await import("../src/lib/analytics-hosts");
const { GoogleAnalytics, analyticsSent, reportPendingSignUp } = await import("../src/components/google-analytics");

interface GtagGlobals {
  dataLayer?: IArguments[];
  gtag?: (...args: (string | Date | Record<string, string | number | (() => void)>)[]) => void;
}
const w = window as Window & GtagGlobals;
/** What was queued for gtag.js, as plain arrays. */
const queued = () => (w.dataLayer ?? []).map((args) => Array.from(args));
const events = () => queued().filter((a) => a[0] === "event");

const UA = navigator.userAgent;
const setUserAgent = (ua: string) => Object.defineProperty(navigator, "userAgent", { value: ua, configurable: true });
const clearCookie = () => (document.cookie = `${GA_SIGN_UP_COOKIE}=; path=/; max-age=0`);
beforeEach(() => {
  delete w.dataLayer;
  delete w.gtag;
});
afterEach(() => {
  cleanup();
  setUserAgent(UA);
  clearCookie();
  document.body.innerHTML = "";
});

describe("shouldTrack", () => {
  it("tracks markbase.so and www, and nothing else", () => {
    expect(shouldTrack("https://markbase.so/blog", false)).toBe(true);
    expect(shouldTrack("https://www.markbase.so/", false)).toBe(true);
    expect(shouldTrack("http://localhost:3003/", false)).toBe(false);
    expect(shouldTrack("https://docs.acme.internal/", false)).toBe(false);
  });

  it("never tracks the desktop app", () => {
    expect(shouldTrack("https://markbase.so/login", true)).toBe(false);
  });
});

describe("shouldTrackThisPage", () => {
  it("tracks the website in a browser, not inside the desktop app's window", () => {
    expect(shouldTrackThisPage()).toBe(true);
    setUserAgent(`${UA} MarkbaseDesktop/2.2.5`);
    expect(shouldTrackThisPage()).toBe(false);
  });
});

describe("GoogleAnalytics", () => {
  it("queues the config and loads gtag for a visitor to markbase.so", async () => {
    const { getByTestId } = render(<GoogleAnalytics id="G-TEST" />);
    await waitFor(() => expect(getByTestId("gtag").dataset.src).toBe("https://www.googletagmanager.com/gtag/js?id=G-TEST"));
    // Nothing waiting to be sent: gtag.js loads when the browser is idle.
    expect(getByTestId("gtag").dataset.strategy).toBe("lazyOnload");
    expect(queued()[0][0]).toBe("js");
    expect(queued()[1]).toEqual(["config", "G-TEST"]);
    expect(events()).toEqual([]);
  });

  it("reports a sign-up the server left, once", async () => {
    document.cookie = `${GA_SIGN_UP_COOKIE}=google; path=/`;
    const view = render(<GoogleAnalytics id="G-TEST" />);
    await waitFor(() => expect(events()).toEqual([["event", "sign_up", expect.objectContaining({ method: "google" })]]));
    // A sign-up to send: gtag.js loads at once, since the page may be leaving.
    expect(view.getByTestId("gtag").dataset.strategy).toBe("afterInteractive");
    expect(document.cookie).not.toContain(GA_SIGN_UP_COOKIE);
    view.unmount();
    render(<GoogleAnalytics id="G-TEST" />);
    await waitFor(() => expect(queued().filter((a) => a[0] === "config")).toHaveLength(2));
    expect(events()).toHaveLength(1);
  });

  it("reports a click on any link to the Mac app, and on nothing else", async () => {
    document.body.innerHTML = `<a id="dl" href="${MAC_DOWNLOAD_URL}"><span id="in">Download for Mac</span></a><a id="other" href="/blog">Blog</a>`;
    const view = render(<GoogleAnalytics id="G-TEST" />);
    await waitFor(() => expect(queued().length).toBeGreaterThan(1));
    const click = (id: string) => document.getElementById(id)!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    // Stop jsdom navigating away on the link.
    document.addEventListener("click", (e) => e.preventDefault());
    click("in");
    click("other");
    document.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(events()).toEqual([
      ["event", "file_download", { file_extension: "dmg", file_name: "Markbase-arm64.dmg", link_url: MAC_DOWNLOAD_URL, link_text: "Download for Mac" }],
    ]);
    view.unmount();
    click("dl");
    expect(events()).toHaveLength(1);
  });

  it("loads nothing inside the desktop app, and leaves a sign-up unreported there", async () => {
    setUserAgent(`${UA} MarkbaseDesktop/2.2.5`);
    document.cookie = `${GA_SIGN_UP_COOKIE}=google; path=/`;
    const { queryAllByTestId } = render(<GoogleAnalytics id="G-TEST" />);
    await new Promise((r) => setTimeout(r, 0));
    expect(queryAllByTestId("gtag")).toHaveLength(0);
    reportPendingSignUp();
    expect(w.dataLayer).toBeUndefined();
    expect(document.cookie).toContain(GA_SIGN_UP_COOKIE);
  });
});

describe("analyticsSent", () => {
  it("waits for the sign-up this page reported to be sent", async () => {
    document.cookie = `${GA_SIGN_UP_COOKIE}=google; path=/`;
    render(<GoogleAnalytics id="G-TEST" />);
    let settled = false;
    const sent = analyticsSent().then(() => (settled = true));
    await waitFor(() => expect(events()).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 0));
    expect(settled).toBe(false);
    // gtag.js sent it.
    const params = events()[0][2] as Record<string, () => void>;
    params.event_callback();
    await sent;
    expect(settled).toBe(true);
  });
});

describe("reportPendingSignUp", () => {
  it("does nothing when there is no sign-up waiting", () => {
    reportPendingSignUp();
    expect(w.dataLayer).toBeUndefined();
  });
});
