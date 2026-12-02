import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { DEFAULT_APP_URL } from "@markbase/shared/instance";
import { logFailure, setFailureReporter } from "@markbase/shared/failure";

// The server's start: the failure reporter is wired from SENTRY_DSN, and what
// Next itself catches is logged and reported like a handler's failure.

const startUserAnalytics = vi.fn();
const startSyncNudges = vi.fn();
const reporter = vi.fn();
const sentryReporter = vi.fn((dsn: string | undefined) => (dsn ? reporter : null));

vi.mock("@/lib/user-analytics", () => ({ startUserAnalytics: () => startUserAnalytics() }));
vi.mock("@/lib/sync-nudges", () => ({ startSyncNudges: () => startSyncNudges() }));
vi.mock("@/lib/sentry", () => ({ sentryReporter: (dsn: string | undefined) => sentryReporter(dsn) }));

const instrumentation = await import("../src/instrumentation");

let error: MockInstance;
beforeEach(() => {
  error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  reporter.mockClear();
  sentryReporter.mockClear();
  startUserAnalytics.mockClear();
  // The hosted app's address: register returns before the invite link.
  vi.stubEnv("APP_URL", DEFAULT_APP_URL);
});
afterEach(() => {
  error.mockRestore();
  vi.unstubAllEnvs();
  setFailureReporter(null);
});

describe("register", () => {
  it("does nothing in the edge runtime", async () => {
    vi.stubEnv("NEXT_RUNTIME", "edge");
    await instrumentation.register();
    expect(startUserAnalytics).not.toHaveBeenCalled();
    expect(sentryReporter).not.toHaveBeenCalled();
  });

  it("sets the Sentry reporter from SENTRY_DSN, and every failure reaches it", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("SENTRY_DSN", "https://key@o1.ingest.sentry.io/2");
    await instrumentation.register();
    expect(startUserAnalytics).toHaveBeenCalledOnce();
    expect(startSyncNudges).toHaveBeenCalled();
    expect(sentryReporter).toHaveBeenCalledWith("https://key@o1.ingest.sentry.io/2");
    const thrown = new Error("boom");
    logFailure("docs_createDoc", thrown);
    expect(reporter).toHaveBeenCalledWith("docs_createDoc", thrown, { code: "unexpected", detail: "boom" });
  });

  it("leaves failures in the log alone when SENTRY_DSN is unset", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    await instrumentation.register();
    expect(sentryReporter).toHaveBeenCalledWith(undefined);
    logFailure("docs_createDoc", new Error("boom"));
    expect(reporter).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith("[docs_createDoc] boom", expect.any(Error));
  });
});

describe("onRequestError", () => {
  it("logs and reports what Next caught, named by the route it happened in", async () => {
    setFailureReporter(reporter);
    const thrown = Object.assign(new Error("render failed"), { digest: "123" });
    await instrumentation.onRequestError(thrown, { path: "/dashboard", method: "GET" }, { routeType: "render" });
    expect(error).toHaveBeenCalledWith("[render GET /dashboard] render failed", thrown);
    expect(reporter).toHaveBeenCalledWith("render GET /dashboard", thrown, { code: "unexpected", detail: "render failed" });
  });
});
