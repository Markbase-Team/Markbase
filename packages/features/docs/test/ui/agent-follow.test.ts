import { describe, expect, it } from "vitest";
import type { StreamChunk } from "@markbase/agent";
import { agentEdits, editedDocument } from "../../src/ui/agent-follow";

const use = (id: string, name: string, input: Record<string, unknown>): StreamChunk => ({ type: "tool_use", id, name, input });
const result = (id: string, content = "", isError = false): StreamChunk => ({ type: "tool_result", id, content, isError });

describe("agentEdits", () => {
  it("tells of a file once while it is written, and again when it is saved", () => {
    const hear = agentEdits();
    expect(hear(use("1", "Write", {}))).toBeUndefined();
    expect(hear(use("1", "Write", { file_path: "/v/Plan.md" }))).toEqual({ file: "/v/Plan.md", docId: null, saved: false });
    expect(hear(use("1", "Write", { file_path: "/v/Plan.md", content: "# Pl" }))).toBeUndefined();
    expect(hear(result("1"))).toEqual({ file: "/v/Plan.md", docId: null, saved: true });
  });

  it("knows a document by the id Markbase's own tools give it", () => {
    const hear = agentEdits();
    expect(hear(use("1", "mcp__markbase__docs_editDoc", { id: "d1", quote: "a", insert: "b" }))).toMatchObject({ docId: "d1" });
    expect(hear(use("2", "mcp__markbase__docs_createDoc", { title: "Plan" }))).toBeUndefined();
    expect(hear(result("2", JSON.stringify({ doc: { id: "d2" } })))).toEqual({ file: null, docId: "d2", saved: true });
    hear(use("3", "mcp__markbase__docs_createDoc", { title: "Plan" }));
    expect(hear(result("3", "made"))).toBeUndefined();
  });

  it("says nothing of reading, searching or commands, and that a refused edit failed", () => {
    const hear = agentEdits();
    for (const [name, input] of [["Read", { file_path: "/v/Plan.md" }], ["Grep", { path: "/v" }], ["Bash", { command: "ls" }]] as const) {
      expect(hear(use(name, name, input))).toBeUndefined();
      expect(hear(result(name))).toBeUndefined();
    }
    hear(use("1", "Edit", { file_path: "/v/Plan.md" }));
    expect(hear(result("1", "no such text", true))).toBeNull();
  });
});

describe("editedDocument", () => {
  const docs = [{ id: "root", path: "Plan.md" }, { id: "cafe", path: "Caf\u00e9.md" }];
  it("is the document at that very path of the vault's folder", () => {
    expect(editedDocument(docs, "/Users/me/Vault/Plan.md", "/Users/me/Vault/")?.id).toBe("root");
    expect(editedDocument(docs, "/Users/me/Vault/Cafe\u0301.md", "/Users/me/Vault")?.id).toBe("cafe");
    // A new file in a folder, and one of another project, are not the Plan that is there.
    expect(editedDocument(docs, "/Users/me/Vault/work/Plan.md", "/Users/me/Vault")).toBeNull();
    expect(editedDocument(docs, "/Users/me/code/Plan.md", "/Users/me/Vault")).toBeNull();
    // Markbase's own agent names it by its path in the vault.
    expect(editedDocument(docs, "Plan.md", null)?.id).toBe("root");
  });
});
