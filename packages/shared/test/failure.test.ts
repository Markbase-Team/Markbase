import { describe, it, expect, vi } from "vitest";
import {
  BUSY_ANSWER,
  UNEXPECTED_ANSWER,
  UPSTREAM_ANSWER,
  answerFailure,
  failureBody,
  failureLogLine,
  failureOf,
  thrownMessage,
} from "../src/failure";
import { SCHEMA_BEHIND_ANSWER } from "../src/schema-behind";

// The catch at the end of a handler: what the caller is told, what the log
// gets, and that the two never swap.

const NOT_NULL = 'null value in column "doc_json" of relation "documents" violates not-null constraint';

describe("thrownMessage", () => {
  it("reads an Error, an object with a message, and anything else as a string", () => {
    expect(thrownMessage(new Error("boom"))).toBe("boom");
    expect(thrownMessage({ code: "23505", message: "duplicate key" })).toBe("duplicate key");
    expect(thrownMessage({ message: 42 })).toBe("[object Object]");
    expect(thrownMessage("a string")).toBe("a string");
    expect(thrownMessage(7)).toBe("7");
    expect(thrownMessage(null)).toBe("null");
    expect(thrownMessage(undefined)).toBe("undefined");
  });
});

describe("failureOf", () => {
  it("is unexpected by default: a 500, the shared sentence, and the error's words for the log", () => {
    expect(failureOf(new Error("boom"))).toEqual({
      code: "unexpected",
      status: 500,
      detail: "boom",
      answer: UNEXPECTED_ANSWER,
    });
  });

  it("is upstream or busy when the handler says so", () => {
    expect(failureOf(new Error("Gmail 503"), "upstream")).toMatchObject({ code: "upstream", status: 502, answer: UPSTREAM_ANSWER });
    expect(failureOf(new Error("lost the race"), "busy")).toMatchObject({ code: "busy", status: 503, answer: BUSY_ANSWER });
  });

  it("recognises a database behind the build whatever kind the handler said", () => {
    const f = failureOf({ code: "23502", message: NOT_NULL }, "busy");
    expect(f).toMatchObject({ code: "schema_behind", status: 500, answer: SCHEMA_BEHIND_ANSWER });
    expect(f.detail).toMatch(/^The database requires a column this build does not fill: null value/);
    expect(f.detail).toMatch(/db push/);
  });

  it("gives the log something to read when nothing was said", () => {
    expect(failureOf(new Error("")).detail).toBe("no detail given");
    expect(failureOf("").detail).toBe("no detail given");
  });

  it("keeps the caller's sentences free of anything the log carries", () => {
    for (const answer of [UNEXPECTED_ANSWER, UPSTREAM_ANSWER, BUSY_ANSWER]) {
      expect(answer).not.toMatch(/db push|supabase|column|table|relation|stack|\.ts\b/i);
    }
  });
});

describe("failureBody and failureLogLine", () => {
  it("split one failure between the two readers", () => {
    const f = failureOf(new Error("permission denied for table skill_files"));
    expect(failureBody(f)).toEqual({ error: UNEXPECTED_ANSWER, code: "unexpected" });
    expect(failureLogLine("skills list", f)).toBe("[skills list] permission denied for table skill_files");
  });
});

describe("answerFailure", () => {
  it("logs where and what, and answers the caller with the sentence, the code and the status", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const thrown = new Error("ECONNRESET");
    const res = answerFailure("inbox list", thrown, { kind: "upstream", headers: { "Access-Control-Allow-Origin": "*" } });
    expect(res.status).toBe(502);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(await res.json()).toEqual({ error: UPSTREAM_ANSWER, code: "upstream" });
    expect(error).toHaveBeenCalledWith("[inbox list] ECONNRESET", thrown);
    error.mockRestore();
  });

  it("is a plain 500 with no options", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = answerFailure("attention", "Request failed");
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: UNEXPECTED_ANSWER, code: "unexpected" });
    expect(error).toHaveBeenCalledWith("[attention] Request failed", "Request failed");
    error.mockRestore();
  });
});
