import { describe, expect, it } from "vitest";
import { docRefsIn, docResolver } from "../src/docs/doc-links";

const doc = (id: string, title: string, path: string | null) => ({ id, title, path });

describe("docRefsIn", () => {
  it("reads wiki links and markdown links, each once", () => {
    expect(docRefsIn("[[Plan]] [[Plan|the plan]] [[a/Notes#Top]] [x](../b/My%20File.md) [y](<c d.md>)")).toEqual(["Plan", "a/Notes", "../b/My File.md", "c d.md"]);
  });
  it("keeps an address that is not properly escaped as it is written", () => {
    expect(docRefsIn("[x](100%.md)")).toEqual(["100%.md"]);
  });
  it("leaves out images, web addresses, headings and code", () => {
    expect(docRefsIn("![[pic.png]] ![p](p.png) [w](https://a.b/c) [m](mailto:a@b.c) [h](#top) `[[code]]`\n```\n[[fence]]\n```\n")).toEqual([]);
  });
});

describe("docResolver", () => {
  const docs = [doc("1", "Launch: plan", "Marketing/Launch - plan.md"), doc("2", "Notes", "a/Notes.md"), doc("3", "Notes", "b/Notes.md"), doc("4", "Loose", null)];
  const idOf = (ref: string) => docResolver(docs)(ref)?.id ?? null;
  it("finds a document by path, file name, title or id", () => {
    expect(["b/notes", "Launch - plan", "launch: plan", "Loose", "dashboard/documents/3"].map(idOf)).toEqual(["3", "1", "1", "4", "3"]);
  });
  it("finds one by an absolute or a relative path", () => {
    expect(["/Users/x/vault/b/Notes.md", "../b/Notes.md", "./a/Notes.md"].map(idOf)).toEqual(["3", "3", "2"]);
  });
  it("answers null for a file that is not there", () => {
    expect(["Nope", "", "  "].map(idOf)).toEqual([null, null, null]);
  });
});
