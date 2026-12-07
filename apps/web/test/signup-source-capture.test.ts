// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://markbase.so/signup"}
import { afterEach, describe, expect, it, vi } from "vitest";

// After an email sign-up the browser reports where it came from, and then
// passes the sign-up the server left on to Google Analytics.

const reportPendingSignUp = vi.fn();
vi.mock("../src/components/google-analytics", () => ({ reportPendingSignUp: () => reportPendingSignUp() }));
const { reportSignupSource } = await import("../src/components/signup-source-capture");

afterEach(() => {
  vi.unstubAllGlobals();
  reportPendingSignUp.mockClear();
});

describe("reportSignupSource", () => {
  it("reports the sign-up to Google Analytics once the server has answered", async () => {
    const fetch = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetch);
    reportSignupSource("/dashboard");
    await vi.waitFor(() => expect(reportPendingSignUp).toHaveBeenCalledOnce());
    expect(fetch).toHaveBeenCalledWith("/api/signup-source?next=%2Fdashboard", { method: "POST", keepalive: true });
  });

  it("stays quiet when the report fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("offline"))));
    reportSignupSource();
    await new Promise((r) => setTimeout(r, 0));
    expect(reportPendingSignUp).not.toHaveBeenCalled();
  });
});
