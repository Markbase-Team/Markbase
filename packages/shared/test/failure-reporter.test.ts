import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { answerFailure, logFailure, setFailureReporter } from "../src/failure";

// Besides the log, a failure goes to the reporter when one is set: after the
// log line, with the failure as recognised, never awaited, and a reporter that
// fails is a log line and nothing more.

let error: MockInstance;
beforeEach(() => {
  error = vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  setFailureReporter(null);
  error.mockRestore();
});

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("setFailureReporter", () => {
  it("tells the reporter where, what was thrown and the failure, after the log line", async () => {
    const reporter = vi.fn();
    setFailureReporter(reporter);
    const thrown = new Error("boom");
    const res = answerFailure("docs_createDoc", thrown, { kind: "upstream" });
    expect(res.status).toBe(502);
    expect(reporter).toHaveBeenCalledWith("docs_createDoc", thrown, { code: "upstream", detail: "boom" });
    expect(error.mock.invocationCallOrder[0]).toBeLessThan(reporter.mock.invocationCallOrder[0]);
  });

  it("tells it the recognised failure, a database behind the build included", () => {
    const reporter = vi.fn();
    setFailureReporter(reporter);
    const thrown = { code: "42P01", message: 'relation "docs.webhooks" does not exist' };
    const failure = logFailure("docs_listWebhooks", thrown);
    expect(failure.code).toBe("schema_behind");
    expect(reporter).toHaveBeenCalledWith("docs_listWebhooks", thrown, failure);
  });

  it("tells nobody once set back to null", () => {
    const reporter = vi.fn();
    setFailureReporter(reporter);
    setFailureReporter(null);
    logFailure("x", new Error("boom"));
    expect(reporter).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledOnce();
  });

  it("logs a reporter that throws, and the failure is still answered", async () => {
    setFailureReporter(() => {
      throw new Error("tracker down");
    });
    const res = answerFailure("x", new Error("boom"));
    expect(res.status).toBe(500);
    expect(error).toHaveBeenCalledWith("[failure reporter] tracker down", expect.any(Error));
  });

  it("logs a reporter that rejects, without waiting for it", async () => {
    let settled = false;
    setFailureReporter(() => Promise.reject(new Error("ENOTFOUND")).finally(() => (settled = true)));
    expect(logFailure("x", new Error("boom")).code).toBe("unexpected");
    expect(settled).toBe(false);
    await flush();
    expect(error).toHaveBeenCalledWith("[failure reporter] ENOTFOUND", expect.any(Error));
  });

  it("accepts a reporter that resolves", async () => {
    const reporter = vi.fn(async () => undefined);
    setFailureReporter(reporter);
    logFailure("x", new Error("boom"));
    await flush();
    expect(reporter).toHaveBeenCalledOnce();
    expect(error).toHaveBeenCalledOnce();
  });
});
