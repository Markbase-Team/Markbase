import { describe, expect, it } from "vitest";
import { inDreamFolder, inKnowledge, intoKnowledge, knowledgeOnceVault, outOfKnowledge } from "../src/docs/knowledge";

describe("the Knowledge folder", () => {
  it("is the one at the vault's root, by that name", () => {
    for (const path of ["Knowledge/a.md", "Knowledge/x/a.md", "/Knowledge/a.md", "./Knowledge//a.md"]) expect(inKnowledge(path)).toBe(true);
    for (const path of [null, undefined, "", "a.md", "Knowledge.md", "Knowledge", "Knowledge base/a.md", "knowledge/a.md", "notes/Knowledge/a.md"]) expect(inKnowledge(path)).toBe(false);
  });

  it("takes a document in with its folders and gives it back where it was", () => {
    expect(intoKnowledge("notes/a.md")).toBe("Knowledge/notes/a.md");
    expect(outOfKnowledge("Knowledge/notes/a.md")).toBe("notes/a.md");
    expect(intoKnowledge("Knowledge/a.md")).toBe("Knowledge/a.md");
    expect(outOfKnowledge("notes/a.md")).toBe("notes/a.md");
  });

  it("knows what a folder made a vault would hold", () => {
    expect(knowledgeOnceVault("work/Knowledge/a.md", "/work/")).toBe(true);
    expect(knowledgeOnceVault("work/a.md", "work")).toBe(false);
    expect(knowledgeOnceVault("Knowledge/a.md", "Knowledge")).toBe(false);
    expect(knowledgeOnceVault("Knowledge/a.md", "")).toBe(false);
    expect(knowledgeOnceVault(null, "work")).toBe(false);
  });

  it("knows the dream's folder from one that starts the same", () => {
    expect(["dream", "dream/a.md", "dream/ops/a.md"].every(inDreamFolder)).toBe(true);
    expect(["", "dreams/a.md", "Knowledge/dream/a.md", "a.md"].some(inDreamFolder)).toBe(false);
  });
});
