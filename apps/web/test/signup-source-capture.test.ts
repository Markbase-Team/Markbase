// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://markbase.so/signup"}
import { afterEach, describe, expect, it, vi } from "vitest";

// After an email sign-up the browser reports where it came from. The server
// takes it from there, Google Analytics included.

const { reportSignupSource } = await import("../src/components/signup-source-capture");

afterEach(() => vi.unstubAllGlobals());

describe("reportSignupSource", () => {
  it("posts the sign-up, with where the person was headed", async () => {
    const fetch = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetch);
    reportSignupSource("/dashboard");
    expect(fetch).toHaveBeenCalledWith("/api/signup-source?next=%2Fdashboard", { method: "POST", keepalive: true });
  });

  it("stays quiet when the report fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("offline"))));
    expect(() => reportSignupSource()).not.toThrow();
    await new Promise((r) => setTimeout(r, 0));
  });
});
