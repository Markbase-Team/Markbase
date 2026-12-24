import { describe, expect, it } from "vitest";
import { inDreamFolder, inKnowledge, inPrivate, intoPrivate, knowledgeOnceVault, outOfPrivate } from "../src/docs/knowledge";

describe("a vault's Knowledge", () => {
  it("is every document but the ones in Private and the dream's own", () => {
    for (const path of [null, undefined, "", "a.md", "notes/a.md", "Knowledge/a.md", "Private.md", "Private notes/a.md", "notes/Private/a.md", "dreams/a.md"]) expect([path, inKnowledge(path), inPrivate(path)]).toEqual([path, true, false]);
    for (const path of ["Private/a.md", "Private/x/a.md", "/Private/a.md", "./Private//a.md", "private/a.md", "PRIVATE/a.md"]) expect([path, inKnowledge(path), inPrivate(path)]).toEqual([path, false, true]);
    expect([inKnowledge("dream/a.md"), inPrivate("dream/a.md")]).toEqual([false, false]);
  });

  it("gives a document up to Private with its folders and takes it back where it was", () => {
    expect(intoPrivate("notes/a.md")).toBe("Private/notes/a.md");
    expect(outOfPrivate("Private/notes/a.md")).toBe("notes/a.md");
    expect(outOfPrivate("private/a.md")).toBe("a.md");
    expect(intoPrivate("Private/a.md")).toBe("Private/a.md");
    expect(outOfPrivate("notes/a.md")).toBe("notes/a.md");
  });

  it("knows which documents a folder made a vault would show to the dream", () => {
    expect(knowledgeOnceVault("Private/a.md", "Private")).toBe(true);
    expect(knowledgeOnceVault("Private/work/a.md", "/Private/work/")).toBe(true);
    expect(knowledgeOnceVault("Private/work/Private/a.md", "Private/work")).toBe(false);
    expect(knowledgeOnceVault("work/a.md", "work")).toBe(false);
    expect(knowledgeOnceVault("work/Private/a.md", "work")).toBe(false);
    expect(knowledgeOnceVault("Private/a.md", "")).toBe(false);
    expect(knowledgeOnceVault(null, "work")).toBe(false);
  });

  it("knows the dream's folder from one that starts the same", () => {
    expect(["dream", "dream/a.md", "dream/ops/a.md"].every(inDreamFolder)).toBe(true);
    expect(["", "dreams/a.md", "Knowledge/dream/a.md", "a.md"].some(inDreamFolder)).toBe(false);
  });
});
