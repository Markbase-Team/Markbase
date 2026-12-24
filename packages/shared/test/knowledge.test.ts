import { describe, expect, it } from "vitest";
import { inDreamFolder, inKnowledge, inPrivate, intoKnowledge, intoPrivate, isPrivate, knowledgeOnceVault } from "../src/docs/knowledge";

describe("a vault's Knowledge", () => {
  it("is every document but the ones in Private and the dream's own", () => {
    for (const path of [null, undefined, "", "a.md", "notes/a.md", "Knowledge/a.md", "Private.md", "Private notes/a.md", "notes/Private/a.md", "dreams/a.md"]) expect([path, inKnowledge(path, "personal"), inPrivate(path)]).toEqual([path, true, false]);
    for (const path of ["Private/a.md", "Private/x/a.md", "/Private/a.md", "./Private//a.md", "private/a.md", "PRIVATE/a.md"]) expect([path, inKnowledge(path, "personal"), inPrivate(path)]).toEqual([path, false, true]);
    expect([inKnowledge("dream/a.md", "personal"), inPrivate("dream/a.md")]).toEqual([false, false]);
  });

  it("gives a document up to Private with its folders and takes it back where it was", () => {
    expect(intoPrivate("notes/a.md", "personal")).toBe("Private/notes/a.md");
    expect(intoKnowledge("Private/notes/a.md", "personal")).toBe("notes/a.md");
    expect(intoKnowledge("private/a.md", "personal")).toBe("a.md");
    expect(intoPrivate("Private/a.md", "personal")).toBe("Private/a.md");
    expect(intoKnowledge("notes/a.md", "personal")).toBe("notes/a.md");
  });

  it("knows which documents a folder made a vault would show to the dream", () => {
    expect(knowledgeOnceVault("Private/a.md", "Private", "personal")).toBe(true);
    expect(knowledgeOnceVault("Private/work/a.md", "/Private/work/", "personal")).toBe(true);
    expect(knowledgeOnceVault("Private/work/Private/a.md", "Private/work", "personal")).toBe(false);
    expect(knowledgeOnceVault("work/a.md", "work", "personal")).toBe(false);
    expect(knowledgeOnceVault("work/Private/a.md", "work", "personal")).toBe(false);
    expect(knowledgeOnceVault("Private/a.md", "", "personal")).toBe(false);
    expect(knowledgeOnceVault(null, "work", "personal")).toBe(false);
  });

  it("knows the dream's folder from one that starts the same", () => {
    expect(["dream", "dream/a.md", "dream/ops/a.md"].every(inDreamFolder)).toBe(true);
    expect(["", "dreams/a.md", "Knowledge/dream/a.md", "a.md"].some(inDreamFolder)).toBe(false);
  });

  it("is not Markbase's own settings for the vault", () => {
    for (const path of [".markbase/views/open.yaml", "/.markbase/views/open.yaml"]) expect([path, inKnowledge(path, "personal"), inKnowledge(path, "team")]).toEqual([path, false, false]);
    expect(inKnowledge(".markbased/a.md", "personal")).toBe(true);
  });

  it("is only what is in the Knowledge folder of a team's vault, and the rest is private", () => {
    // The same paths the database is asked about in supabase/tests/team_vaults.test.sql.
    for (const path of [null, undefined, "", "a.md", "notes/a.md", "Private/a.md", "knowledge/a.md", "/Knowledge/a.md", "Knowledge", "Knowledge.md", "Knowledges/a.md", "Private/Knowledge/a.md", "dream/a.md"]) expect([path, inKnowledge(path, "team"), isPrivate(path, "team")]).toEqual([path, false, true]);
    for (const path of ["Knowledge/a.md", "Knowledge/x/a.md", "Knowledge/Private/a.md"]) expect([path, inKnowledge(path, "team"), isPrivate(path, "team")]).toEqual([path, true, false]);
  });

  it("moves a team's document between the two with its folders", () => {
    expect(["a.md", "x/a.md", "Private/x/a.md", "Knowledge/x/a.md"].map((p) => intoKnowledge(p, "team"))).toEqual(["Knowledge/a.md", "Knowledge/x/a.md", "Knowledge/x/a.md", "Knowledge/x/a.md"]);
    expect(["a.md", "Knowledge/x/a.md", "Private/x/a.md"].map((p) => intoPrivate(p, "team"))).toEqual(["Private/a.md", "Private/x/a.md", "Private/x/a.md"]);
    expect(knowledgeOnceVault("work/a.md", "work", "team")).toBe(true);
    expect(knowledgeOnceVault("Knowledge/a.md", "Knowledge", "team")).toBe(false);
  });
});
