import type { StreamChunk } from "@markbase/agent";
import { beforeEach, describe, expect, it } from "vitest";
import { documentOfFile, fileTitle, followDocument, type FirstDocument } from "../../src/ui/first-document";

// What the canvas learns about the first document from the agent's answer.

let doc: FirstDocument;
beforeEach(() => {
  doc = { vaultId: "v1", writer: "Ada's Claude", askedAt: 1, asked: "Plan a launch", prompt: null, failed: null, step: "reading", path: null, text: "", toolId: null, docId: null, answered: false };
});
const tell = (...chunks: StreamChunk[]) => {
  doc = chunks.reduce(followDocument, doc);
  return doc;
};
const write = (input: { file_path?: string; content?: string }, id = "w"): StreamChunk => ({ type: "tool_use", id, name: "Write", input });

describe("followDocument", () => {
  it("says what it is doing, then shows the text as it grows, until the file is saved", () => {
    expect(tell({ type: "tool_use", id: "a", name: "Glob", input: {} }).step).toBe("looking");
    expect(tell({ type: "tool_use", id: "b", name: "WebSearch", input: {} }).step).toBe("searching");
    expect(tell(write({}))).toMatchObject({ step: "writing", path: null, text: "" });
    tell(write({ file_path: "/v/Launch plan.md", content: "# La" }));
    expect(tell(write({ file_path: "/v/Launch plan.md", content: "# Launch" }))).toMatchObject({ path: "/v/Launch plan.md", text: "# Launch" });
    expect(tell({ type: "tool_result", id: "a", content: "" }).step).toBe("writing");
    expect(tell({ type: "tool_result", id: "w", content: "ok" }).step).toBe("saving");
    // One document is followed.
    expect(tell(write({ file_path: "/v/Other.md", content: "x" }, "w2")).path).toBe("/v/Launch plan.md");
  });

  it("starts over when the file could not be written, and takes no notice of files that are not documents", () => {
    tell(write({ file_path: "/v/a.md", content: "x" }), { type: "tool_result", id: "w", content: "no", isError: true });
    expect(doc).toMatchObject({ step: "reading", path: null, text: "" });
    expect(tell(write({ file_path: "/v/run.sh", content: "ls" })).step).toBe("reading");
  });

  it("opens a document they already had when that is what it changes", () => {
    tell({ type: "tool_use", id: "e", name: "Edit", input: { file_path: "/v/Notes.md" } }, { type: "tool_result", id: "e", content: "ok" });
    expect(doc).toMatchObject({ step: "saving", path: "/v/Notes.md" });
  });
});

describe("documentOfFile", () => {
  const docs = [{ path: "Plan.md" }, { path: "work/Plan.md" }, { path: "Caf\u00e9.md" }, { path: null }];
  it("finds the document at the file's own path, not one of the same name elsewhere", () => {
    expect(documentOfFile(docs, "/Users/me/Markbase/My Vault/work/Plan.md")).toBe(docs[1]);
    expect(documentOfFile(docs, "/Users/me/Markbase/My Vault/Plan.md")).toBe(docs[0]);
    expect(documentOfFile(docs, "/Users/me/Markbase/My Vault/Launch Plan.md")).toBeNull();
    // macOS may spell an accent as two characters.
    expect(documentOfFile(docs, "/v/Cafe\u0301.md")).toBe(docs[2]);
  });
  it("names a file as its document is named", () => expect(fileTitle("/v/work/Launch plan.md")).toBe("Launch plan"));
});
