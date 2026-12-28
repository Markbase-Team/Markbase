import { describe, expect, it } from "vitest";
import type { Json, JsonObject } from "@markbase/shared/json";
import { OwnRunError, readOwnRun } from "../src/server/own-run";

// What a person's own computer hands in: every field is checked, and what is
// not known is dropped.

const [RUN, A, B, PAGE] = ["1", "2", "3", "4"].map((n) => `${n.repeat(8)}-1111-4111-8111-${n.repeat(12)}`);
const place = (id: string, more: JsonObject = {}): JsonObject => ({ in: "document", id, title: "T", anchor: { exact: "x", prefix: "", suffix: "", line: 1 }, ...more });
const finding = (more: JsonObject = {}): JsonObject => ({ id: "f", kind: "outdated", action: "change", reason: "r", targets: [place(A, { newText: "y", unaccepted: true })], evidence: [place(B)], ...more });
const page = (more: JsonObject = {}): JsonObject => ({ id: PAGE, status: "live", slug: "a-page", title: "A page", text: "t", ...more });
const result = (more: JsonObject = {}): JsonObject => ({ pages: [], findings: [], settled: [], done: [], failed: [], endedBy: null, ...more });

describe("what an owner's own run hands in", () => {
  it("is taken field by field", () => {
    const whole = result({
      pages: [page({ base: "b" }), page({ status: "merged", text: undefined as never, into: { id: A, slug: "other" } }), { id: PAGE, status: "archived", slug: "s", title: "S", into: null }, { id: PAGE, status: "removed", slug: "s", title: "S" }],
      findings: [finding({ from: "2027-03-01" }), finding({ kind: "conflict", targets: [place(A), place(B)], evidence: [] }), finding({ targets: [place(A, { anchor: null })] })],
      start: ["- Prices: [[prices]]"],
      settled: ["f0"],
      done: [A],
      failed: [{ id: B, error: "Too long." }],
      endedBy: "limit",
    });
    const read = readOwnRun({ run: RUN, cost: 1.5, result: { ...whole, memory: { dream: {} } }, vault: "x" });
    expect(read).toEqual({
      run: RUN,
      cost: 1.5,
      error: null,
      result: {
        ...whole,
        pages: [page({ base: "b" }), { id: PAGE, status: "merged", slug: "a-page", title: "A page", into: { id: A, slug: "other" } }, { id: PAGE, status: "archived", slug: "s", title: "S", into: null }, { id: PAGE, status: "removed", slug: "s", title: "S", into: null }],
      },
    });
    expect(readOwnRun({ run: RUN, result: { ...result(), endedBy: undefined as never } })).toMatchObject({ cost: null, result: { endedBy: null } });
  });

  it("is a reason when there is no result", () => {
    expect(readOwnRun({ run: RUN, error: ` ${"No model. ".repeat(100)}` })).toMatchObject({ result: null, error: expect.stringMatching(/^No model\./) });
    expect(readOwnRun({ run: RUN, error: "x".repeat(1000) }).error).toHaveLength(300);
  });

  it.each<[string, Json]>([
    ["The body must be an object", null],
    ["run must be the id", { run: "1", error: "x" }],
    ["error must be a text", { run: RUN }],
    ["error must say why", { run: RUN, error: "  " }],
    ["cost must be a number", { run: RUN, error: "x", cost: -1 }],
    ["result must be an object", { run: RUN, result: [] }],
    ["result.pages must be a list", { run: RUN, result: {} }],
    ["must have the passages it is about", { run: RUN, result: result({ findings: [finding({ evidence: [place(B, { anchor: null })] })] }) }],
    ["must have the passages it is about", { run: RUN, result: result({ findings: [finding({ kind: "conflict", targets: [place(A, { anchor: null }), place(B)], evidence: [] })] }) }],
    ["must have the passages it is about", { run: RUN, result: result({ findings: [finding({ targets: [place(A, { anchor: null }), place(B)], evidence: [] })] }) }],
    ["result.start[0] must be one line", { run: RUN, result: result({ start: ["a\nb"] }) }],
    ["result.done[0] must be the id", { run: RUN, result: result({ done: ["all"] }) }],
    ["result.failed[0].error must be a text", { run: RUN, result: result({ failed: [{ id: A }] }) }],
    ["result.endedBy must be one of limit, model", { run: RUN, result: result({ endedBy: "me" }) }],
    ["result.pages[0].status must be one of", { run: RUN, result: result({ pages: [page({ status: "new" })] }) }],
    ["result.pages[0].into.slug must be the name", { run: RUN, result: result({ pages: [page({ status: "merged", into: { id: A, slug: "" } })] }) }],
    // An agent reports nothing about the dream's own pages, and no passage without its words.
    ["result.findings[0].targets[0].in must be one of document", { run: RUN, result: result({ findings: [finding({ targets: [place(A, { in: "page" })] })] }) }],
    ["anchor.line must be the number", { run: RUN, result: result({ findings: [finding({ targets: [place(A, { anchor: { exact: "x", prefix: "", suffix: "", line: 0 } })] })] }) }],
    ["anchor.exact must have words", { run: RUN, result: result({ findings: [finding({ targets: [place(A, { anchor: { exact: "", prefix: "", suffix: "", line: 1 } })] })] }) }],
    ["result.findings[0].id must not be empty", { run: RUN, result: result({ findings: [finding({ id: "" })] }) }],
    ["must be about two documents", { run: RUN, result: result({ findings: [finding({ evidence: [place(A)] })] }) }],
    ["must be about two documents", { run: RUN, result: result({ findings: [finding({ targets: [] })] }) }],
  ])("is refused: %s", (why, body) => {
    expect(() => readOwnRun(body)).toThrow(OwnRunError);
    expect(() => readOwnRun(body)).toThrow(why);
  });

  it.each(["../Private/diary", "a/b", "a\\b", "..", ".hidden", "", "x".repeat(201)])("names no page outside the dream's folder: %s", (slug) => {
    expect(() => readOwnRun({ run: RUN, result: result({ pages: [page({ slug })] }) })).toThrow("must be the name of a file");
  });
});
