import { describe, it, expect, vi, beforeEach, type MockInstance } from "vitest";
import {
  BUSY_ANSWER,
  SCHEMA_BEHIND_ANSWER,
  UNEXPECTED_ANSWER,
  UPSTREAM_ANSWER,
  answerFailure,
  failureAnswer,
  logFailure,
  thrownMessage,
} from "../src/failure";

// The catch at the end of a handler: what the caller is told, what the log
// gets, and that the two never swap.

const NOT_NULL = 'null value in column "doc_json" of relation "documents" violates not-null constraint';

let error: MockInstance;
beforeEach(() => {
  error = vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("thrownMessage", () => {
  it("reads an Error, an object with a message, and anything else as a string", () => {
    expect(thrownMessage(new Error("boom"))).toBe("boom");
    expect(thrownMessage({ code: "23505", message: "duplicate key" })).toBe("duplicate key");
    expect(thrownMessage({ message: 42 })).toBe("[object Object]");
    expect(thrownMessage("a string")).toBe("a string");
    expect(thrownMessage(7)).toBe("7");
    expect(thrownMessage(null)).toBe("null");
    expect(thrownMessage(undefined)).toBe("undefined");
    error.mockRestore();
  });
});

describe("logFailure", () => {
  it("is unexpected by default, and logs where and what with the error", () => {
    const boom = new Error("boom");
    expect(logFailure("notes list", boom)).toEqual({ code: "unexpected", detail: "boom" });
    expect(error).toHaveBeenCalledWith("[notes list] boom", boom);
    error.mockRestore();
  });

  it("is upstream or busy when the handler says so", () => {
    expect(logFailure("inbox", new Error("Gmail 503"), "upstream")).toEqual({ code: "upstream", detail: "Gmail 503" });
    expect(logFailure("save", new Error("lost the race"), "busy")).toEqual({ code: "busy", detail: "lost the race" });
    error.mockRestore();
  });

  it("recognises a database behind the build whatever kind the handler said, with the operator's line", () => {
    const f = logFailure("docs_createDoc", { code: "23502", message: NOT_NULL }, "busy");
    expect(f.code).toBe("schema_behind");
    expect(f.detail).toMatch(/^The database requires a column this build does not fill: null value/);
    expect(f.detail).toMatch(/db push/);
    expect(error).toHaveBeenCalledWith(`[docs_createDoc] ${f.detail}`, { code: "23502", message: NOT_NULL });
    error.mockRestore();
  });

  it("gives the log something to read when nothing was said", () => {
    expect(logFailure("x", new Error("")).detail).toBe("no detail given");
    expect(logFailure("x", "").detail).toBe("no detail given");
    error.mockRestore();
  });
});

describe("failureAnswer", () => {
  it("gives each code its status and its sentence, and nothing of the detail", () => {
    expect(failureAnswer({ code: "unexpected", detail: "boom" })).toEqual({ status: 500, body: { error: UNEXPECTED_ANSWER, code: "unexpected" } });
    expect(failureAnswer({ code: "upstream", detail: "x" })).toEqual({ status: 502, body: { error: UPSTREAM_ANSWER, code: "upstream" } });
    expect(failureAnswer({ code: "busy", detail: "x" })).toEqual({ status: 503, body: { error: BUSY_ANSWER, code: "busy" } });
    expect(failureAnswer({ code: "schema_behind", detail: "x" })).toEqual({ status: 500, body: { error: SCHEMA_BEHIND_ANSWER, code: "schema_behind" } });
    error.mockRestore();
  });

  // The caller is the instance's user, not its operator: nothing of the schema,
  // nothing to run, nothing of the code.
  it("keeps every sentence free of what the log carries", () => {
    for (const answer of [UNEXPECTED_ANSWER, UPSTREAM_ANSWER, BUSY_ANSWER, SCHEMA_BEHIND_ANSWER]) {
      expect(answer).not.toMatch(/db push|supabase|migration|column|table|relation|stack|\.ts\b/i);
    }
    error.mockRestore();
  });
});

describe("answerFailure", () => {
  it("logs where and what, and answers the caller with the sentence, the code, the status and the headers", async () => {
    const thrown = new Error("ECONNRESET");
    const res = answerFailure("inbox list", thrown, { kind: "upstream", headers: { "Access-Control-Allow-Origin": "*" } });
    expect(res.status).toBe(502);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(await res.json()).toEqual({ error: UPSTREAM_ANSWER, code: "upstream" });
    expect(error).toHaveBeenCalledWith("[inbox list] ECONNRESET", thrown);
    error.mockRestore();
  });

  it("is a plain 500 with no options", async () => {
    const res = answerFailure("attention", "Request failed");
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: UNEXPECTED_ANSWER, code: "unexpected" });
    expect(error).toHaveBeenCalledWith("[attention] Request failed", "Request failed");
    error.mockRestore();
  });

  it("answers a failure the handler planned for in its own words, with its status, and tells the log nothing", async () => {
    const expected = { matching: /anchor not found/i, status: 422 };
    const res = answerFailure("docs_editDoc", new Error("Anchor not found: Status"), { expected, headers: { "X-A": "1" } });
    expect(res.status).toBe(422);
    expect(res.headers.get("X-A")).toBe("1");
    expect(await res.json()).toEqual({ error: "Anchor not found: Status" });
    expect(error).not.toHaveBeenCalled();
    // The same catch, a failure it did not plan for.
    const other = answerFailure("docs_editDoc", new Error("permission denied"), { expected });
    expect(other.status).toBe(500);
    expect(await other.json()).toEqual({ error: UNEXPECTED_ANSWER, code: "unexpected" });
    expect(error).toHaveBeenCalledWith("[docs_editDoc] permission denied", expect.any(Error));
    error.mockRestore();
  });
});
