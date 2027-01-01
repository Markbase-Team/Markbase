import { describe, expect, it } from "vitest";
import { addComment, createDoc, listCommentThreads, readerText, setMarkdown, versionActor, versionCreditText, writerText } from "../../src/docs";

// Markbase's own agent was called "Markbase's Claude", and documents hold edits
// and comments under that name. Everyone sees the name it has now.

describe("the former name of Markbase's own agent", () => {
  const was = { author: "Markbase", agents: ["claude"] };
  it("is shown as Markbase wherever an edit or a read is credited", () => {
    expect(versionCreditText(was)).toBe("Markbase");
    expect(versionActor(was)).toEqual({ name: "Markbase", agent: true });
    expect(writerText({ kind: "agent", person: "Markbase", agents: ["claude"] })).toBe("Markbase");
    expect(readerText({ agent: "claude", owner: "Markbase", count: 1, lastAt: 1 })).toBe("Markbase");
  });
  it("leaves a person's own Claude its name", () => {
    expect(versionActor({ author: "Jessie", agents: ["claude"] }).name).toBe("Jessie's Claude");
  });
  it("is shown as Markbase on a comment", () => {
    const doc = createDoc();
    setMarkdown(doc, "Hello.");
    addComment(doc, { body: "Hi", author: { name: "Markbase's Claude", userId: null, agent: true } });
    expect(JSON.stringify(listCommentThreads(doc))).toContain('"authorName":"Markbase"');
  });
});
