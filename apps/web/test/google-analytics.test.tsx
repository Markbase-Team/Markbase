// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://markbase.so/"}
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";

// Google Analytics hears only about visitors to markbase.so: not the dev
// server, a self-hosted copy or the desktop app.

vi.mock("next/script", () => ({
  default: ({ id, src, children }: { id?: string; src?: string; children?: ReactNode }) => (
    <script data-testid="gtag" data-id={id} data-src={src}>
      {children}
    </script>
  ),
}));
const { shouldTrack, shouldTrackThisPage } = await import("../src/lib/analytics-hosts");
const { GoogleAnalytics } = await import("../src/components/google-analytics");

const UA = navigator.userAgent;
const setUserAgent = (ua: string) => Object.defineProperty(navigator, "userAgent", { value: ua, configurable: true });
afterEach(() => {
  cleanup();
  setUserAgent(UA);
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
  it("loads gtag for a visitor to markbase.so", async () => {
    const { getAllByTestId } = render(<GoogleAnalytics id="G-TEST" />);
    await waitFor(() => expect(getAllByTestId("gtag")).toHaveLength(2));
    const [lib, init] = getAllByTestId("gtag");
    expect(lib.dataset.src).toBe("https://www.googletagmanager.com/gtag/js?id=G-TEST");
    expect(init.dataset.id).toBe("gtag-init");
    expect(init.textContent).toContain("gtag('config', 'G-TEST')");
  });

  it("loads nothing inside the desktop app", async () => {
    setUserAgent(`${UA} MarkbaseDesktop/2.2.5`);
    const { queryAllByTestId } = render(<GoogleAnalytics id="G-TEST" />);
    await new Promise((r) => setTimeout(r, 0));
    expect(queryAllByTestId("gtag")).toHaveLength(0);
  });
});
