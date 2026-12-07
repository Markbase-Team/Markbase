// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://markbase.so/"}
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";

// Google Analytics hears only about real visitors to markbase.so: not the dev
// server, a self-hosted copy, the desktop app, or a browser the team marked as
// its own with ?internal=1.

vi.mock("next/script", () => ({
  default: ({ id, src, children }: { id?: string; src?: string; children?: ReactNode }) => (
    <script data-testid="gtag" data-id={id} data-src={src}>
      {children}
    </script>
  ),
}));
const { analyticsDecision, decideForThisPage, INTERNAL_KEY } = await import("../src/lib/analytics-opt-out");
const { GoogleAnalytics } = await import("../src/components/google-analytics");

// An in-memory localStorage (Node's own global hides jsdom's).
const store = new Map<string, string>();
const memoryStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};
const useStorage = (s: object) => Object.defineProperty(window, "localStorage", { value: s, configurable: true });
useStorage(memoryStorage);

const UA = navigator.userAgent;
afterEach(() => {
  cleanup();
  store.clear();
  useStorage(memoryStorage);
  window.history.replaceState(null, "", "/");
  Object.defineProperty(navigator, "userAgent", { value: UA, configurable: true });
  vi.restoreAllMocks();
});

describe("analyticsDecision", () => {
  it("tracks markbase.so and www, and nothing else", () => {
    expect(analyticsDecision("https://markbase.so/blog", null, false)).toEqual({ track: true });
    expect(analyticsDecision("https://www.markbase.so/", null, false)).toEqual({ track: true });
    expect(analyticsDecision("http://localhost:3003/", null, false)).toEqual({ track: false });
    expect(analyticsDecision("https://docs.acme.internal/", null, false)).toEqual({ track: false });
  });

  it("never tracks the desktop app", () => {
    expect(analyticsDecision("https://markbase.so/login", null, true)).toEqual({ track: false });
  });

  it("skips a browser marked as the team's, and ?internal=1 / =0 set and clear the mark", () => {
    expect(analyticsDecision("https://markbase.so/", "1", false)).toEqual({ track: false });
    expect(analyticsDecision("https://markbase.so/?internal=1", null, false)).toEqual({ track: false, remember: "1" });
    expect(analyticsDecision("https://markbase.so/?internal=0", "1", false)).toEqual({ track: true, remember: null });
    expect(analyticsDecision("https://markbase.so/?internal=yes", null, false)).toEqual({ track: true });
  });
});

describe("decideForThisPage", () => {
  it("remembers the opt-out for later pages, and forgets it on ?internal=0", () => {
    expect(decideForThisPage()).toBe(true);
    window.history.replaceState(null, "", "/?internal=1");
    expect(decideForThisPage()).toBe(false);
    expect(store.get(INTERNAL_KEY)).toBe("1");
    window.history.replaceState(null, "", "/pricing");
    expect(decideForThisPage()).toBe(false);
    window.history.replaceState(null, "", "/?internal=0");
    expect(decideForThisPage()).toBe(true);
    expect(store.has(INTERNAL_KEY)).toBe(false);
  });

  it("does not track the website inside the desktop app's window", () => {
    Object.defineProperty(navigator, "userAgent", { value: `${UA} MarkbaseDesktop/2.2.5`, configurable: true });
    expect(decideForThisPage()).toBe(false);
  });

  it("still decides when storage is blocked", () => {
    const blocked = () => {
      throw new Error("blocked");
    };
    useStorage({ getItem: blocked, setItem: blocked, removeItem: blocked });
    expect(decideForThisPage()).toBe(true);
    window.history.replaceState(null, "", "/?internal=1");
    expect(decideForThisPage()).toBe(false);
  });
});

describe("GoogleAnalytics", () => {
  it("loads gtag for a real visitor", async () => {
    const { getAllByTestId } = render(<GoogleAnalytics id="G-TEST" />);
    await waitFor(() => expect(getAllByTestId("gtag")).toHaveLength(2));
    const [lib, init] = getAllByTestId("gtag");
    expect(lib.dataset.src).toBe("https://www.googletagmanager.com/gtag/js?id=G-TEST");
    expect(init.dataset.id).toBe("gtag-init");
    expect(init.textContent).toContain("gtag('config', 'G-TEST')");
  });

  it("loads nothing for the team's own browser", async () => {
    store.set(INTERNAL_KEY, "1");
    const { queryAllByTestId } = render(<GoogleAnalytics id="G-TEST" />);
    await new Promise((r) => setTimeout(r, 0));
    expect(queryAllByTestId("gtag")).toHaveLength(0);
  });
});
