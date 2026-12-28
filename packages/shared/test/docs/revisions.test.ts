import { describe, expect, it } from "vitest";
import type * as Y from "yjs";
import { createDoc, getMarkdown, setMarkdown } from "../../src/docs/crdt";
import { checkpoint, ownHistory } from "../../src/docs/versions";
import { foldEdit, similarity, startsAlike } from "../../src/docs/review-blocks";
import { noteVersion, readReview, writeReview } from "../../src/docs/review-state";
import {
  acceptRevisions,
  acceptedMarkdown,
  applyAcceptedEdit,
  ensureReview,
  pendingRevisions,
  rejectRevisions,
  RevisionError,
  revisionsOf,
  setTracking,
  textFingerprint,
  withoutRoundTrips,
  type Revision,
} from "../../src/docs/revisions";
import type { TimelineVersion } from "../../src/docs/doc-events";

const at = (n: number) => Date.parse("2026-12-10T09:00:00Z") + n * 60_000;

/** As someone who typed none of it sees it, unless `viewer` says who. */
function pending(doc: Y.Doc, viewer: string | null = null) {
  return revisionsOf(doc, viewer);
}

function revisions(doc: Y.Doc, viewer: string | null = null): Revision[] {
  return pending(doc, viewer).revisions;
}

function idOf(doc: Y.Doc, test: (r: Revision) => boolean): string {
  const found = revisions(doc).find(test);
  if (!found) throw new Error("no such revision");
  return found.id;
}

/** A document made by Yue, then written to by whoever `edits` names, one version each. */
function docWith(text: string, edits: [string, { author?: string; agents?: string[] }][] = []): Y.Doc {
  const doc = createDoc(text);
  checkpoint(doc, { author: "Yue", at: at(0) });
  edits.forEach(([next, who], i) => {
    setMarkdown(doc, next);
    checkpoint(doc, { ...who, at: at(i + 1) });
  });
  return doc;
}

const BASE = "# Plan\n\nOne.\n\nTwo.\n\n- a\n- b\n";
/** Long enough that three revisions are not a rewrite. */
const LONG = BASE + "\nThree.\n\nThree more.\n\nFive.\n\nSix.\n";

describe("the review state", () => {
  it("starts with the document as made, which is not a revision", () => {
    const doc = docWith(BASE);
    expect(readReview(doc)).toEqual({ accepted: BASE, since: 0, tracking: true });
    expect(pending(doc)).toMatchObject({ tracking: true, revisions: [], changes: { mode: "none", from: { kind: "review" }, since: 0 } });
  });

  it("starts from the version before for a document that had history before tracking", () => {
    const doc = docWith(BASE, [[BASE.replace("One.", "One more."), { author: "Sam" }]]);
    doc.getMap("review").clear();
    expect(readReview(doc)).toBeNull();
    setMarkdown(doc, "---\nowner: x\n---\n" + getMarkdown(doc).replace("Two.", "Two more."));
    checkpoint(doc, { author: "Ana" });
    // Only Ana's edit is a revision; the front matter came along without being one.
    expect(readReview(doc)).toEqual({ accepted: "---\nowner: x\n---\n" + BASE.replace("One.", "One more."), since: 1, tracking: true });
    expect(revisions(doc).map((r) => r.now)).toEqual(["Two more."]);
  });

  it("reads tracking as on unless it was turned off, and writes only what it is given", () => {
    const doc = createDoc("x");
    writeReview(doc, { accepted: "x", since: 0 });
    expect(readReview(doc)?.tracking).toBe(true);
    writeReview(doc, { tracking: false });
    expect(readReview(doc)).toEqual({ accepted: "x", since: 0, tracking: false });
  });

  it("leaves the state alone when a tracked edit changes nothing accepted", () => {
    const doc = docWith(BASE);
    let writes = 0;
    doc.getMap("review").observe(() => writes++);
    noteVersion(doc, BASE, BASE.replace("One.", "One more."), 0, null);
    expect(writes).toBe(0);
  });
});

describe("foldEdit", () => {
  it("applies an edit to text that moved on, and takes the edit where they clash", () => {
    expect(foldEdit("a", "a", "b")).toBe("b");
    expect(foldEdit("a", "b", "a")).toBe("b");
    expect(foldEdit("1\n2\n3\n4\n5", "1\nX\n3\n4\n5", "1\n2\n3\n4\nY")).toBe("1\nX\n3\n4\nY");
    expect(foldEdit("1\n2\n3", "1\nX\n3", "1\nY\n3")).toBe("1\nY\n3");
  });
});

describe("pendingRevisions", () => {
  it("marks a changed, an added and a removed block, each with who and when", () => {
    const doc = docWith(LONG, [
      [LONG.replace("One.", "One changed.").replace("- b\n", "- b\n- c\n"), { author: "Yue", agents: ["codex"] }],
      [LONG.replace("One.", "One changed.").replace("Two.\n\n", "").replace("- b\n", "- b\n- c\n"), { author: "Jessie" }],
    ]);
    const p = pending(doc);
    expect(p.revisions).toEqual([
      { id: "u1", kind: "changed", was: "One.", now: "One changed.", at: new Date(at(1)).toISOString(), by: [{ name: "Yue's Codex", agent: true }], edits: 1 },
      { id: "r2", kind: "removed", was: "Two.", now: null, at: new Date(at(2)).toISOString(), by: [{ name: "Jessie", agent: false }], edits: 1 },
      { id: "u4", kind: "added", was: null, now: "- c", at: new Date(at(1)).toISOString(), by: [{ name: "Yue's Codex", agent: true }], edits: 1 },
    ]);
    expect(p.changes.mode).toBe("inline");
    expect(p.changes.units.map((u) => [u.index, u.kind, u.was])).toEqual([[1, "changed", "One."], [4, "added", null]]);
    expect(p.changes.removed).toEqual([{ before: 2, texts: ["Two."], authors: [{ name: "Jessie", agent: false }], at: new Date(at(2)).toISOString() }]);
    expect(p.history.get(1)).toEqual([{ version: 1, at: new Date(at(1)).toISOString(), actor: { name: "Yue's Codex", agent: true }, text: "One changed." }]);
    expect(p.base).toBe(textFingerprint(getMarkdown(doc)));
  });

  it("calls a change of markup alone formatting, and counts each version that touched a block", () => {
    const doc = docWith(BASE, [
      [BASE.replace("One.", "**One.**"), { author: "Sam" }],
      [BASE.replace("One.", "*One.*"), { author: "Ana" }],
    ]);
    expect(revisions(doc)).toMatchObject([{ id: "u1", kind: "format", was: "One.", now: "*One.*", edits: 2, by: [{ name: "Sam" }, { name: "Ana" }] }]);
  });

  it("keeps a block deleted and an unlike one written in its place apart", () => {
    const doc = docWith(BASE, [[BASE.replace("Two.", "Completely different words here."), { author: "Sam" }]]);
    // The new one sits where the old one was; the old one is marked after it.
    expect(revisions(doc).map((r) => [r.id, r.kind])).toEqual([["u2", "added"], ["r3", "removed"]]);
  });

  it("takes a short line written out long for one change, and puts it back whole", () => {
    const text = "# Plan\n\nThe budget is not decided yet.\n\nEnd.\n";
    const long = text.replace("not decided yet.", "400 euros a person: 250 for the room, 100 for food and 50 for travel inside the city.");
    const doc = docWith(text, [[long, { author: "Yue", agents: ["codex"] }]]);
    expect(revisions(doc)).toMatchObject([{ id: "u1", kind: "changed", was: "The budget is not decided yet." }]);
    rejectRevisions(doc, ["u1"], null);
    expect(getMarkdown(doc)).toBe(text);
  });

  it("leaves a removed line to the later one that is it reworded, not to one that only begins alike", () => {
    const text = "Day one starts at ten.\n";
    const doc = docWith(text, [["Day one starts with a long walk around the lake for everyone who has come by train.\n\nDay one starts at eleven.\n", { author: "Sam" }]]);
    expect(revisions(doc).map((r) => [r.id, r.kind])).toEqual([["u0", "added"], ["u1", "changed"]]);
  });

  it("puts units skipped before a reworded one down as removed before it", () => {
    const text = "# Plan\n\nAlpha beta gamma.\n\nDelta epsilon zeta.\n\nEnd.\n";
    const doc = docWith(text, [["# Plan\n\nDelta epsilon zeta eta.\n\nEnd.\n", { author: "Sam" }]]);
    expect(revisions(doc).map((r) => [r.id, r.kind, r.was])).toEqual([
      ["r1", "removed", "Alpha beta gamma."],
      ["u1", "changed", "Delta epsilon zeta."],
    ]);
  });

  it("counts only what came after a block was last accepted", () => {
    const doc = docWith(BASE, [[BASE.replace("One.", "One A."), { author: "Sam" }]]);
    acceptRevisions(doc, ["u1"], null);
    expect(revisions(doc)).toEqual([]);
    setMarkdown(doc, BASE.replace("One.", "One B."));
    checkpoint(doc, { author: "Ana", at: at(5) });
    expect(revisions(doc)).toMatchObject([{ id: "u1", was: "One A.", now: "One B.", by: [{ name: "Ana" }], edits: 1 }]);
  });

  it("leaves out edits a block came back from: typed and undone", () => {
    const claude = BASE.replace("One.", "One, reworded.");
    const doc = docWith(BASE, [
      [claude, { author: "Yue", agents: ["claude"] }],
      [claude.replace("One, reworded.", "One, reworded, and more."), { author: "Jessie" }],
      [claude, { author: "Jessie" }],
    ]);
    // Three versions in the history, one revision: Claude's, with no warning.
    expect(ownHistory(doc)).toHaveLength(4);
    expect(revisions(doc)).toMatchObject([{ id: "u1", now: "One, reworded.", by: [{ name: "Yue's Claude" }], edits: 1, at: new Date(at(1)).toISOString() }]);
    expect(pending(doc).changes.units[0].churn).toBe(false);
    expect(pending(doc).history.get(1)!.map((t) => t.version)).toEqual([1]);
  });

  it("keeps edits that went on from a block's earlier text, and drops a loop in the middle", () => {
    const t = (key: string, version: number) => ({ version, at: "", actor: { name: "A", agent: false }, text: key, key });
    expect(withoutRoundTrips([t("a", 1), t("b", 2), t("c", 3)]).map((x) => x.version)).toEqual([1, 2, 3]);
    expect(withoutRoundTrips([t("a", 1), t("b", 2), t("c", 3), t("b", 4), t("d", 5)]).map((x) => x.version)).toEqual([1, 2, 5]);
  });

  it("names nobody for a change no version has recorded yet", () => {
    const review = { accepted: "Old.\n\nGone.\n", since: 0, tracking: true };
    const someone = { name: "Someone", agent: false };
    // Typed after Sam's version: neither the new block nor the removal is Sam's.
    const versions: TimelineVersion[] = [{ index: 0, at: at(0), content: "Old.\n\nGone.\n", author: "Sam" }];
    const p = pendingRevisions({ versions, review, markdown: "New.\n" });
    expect(p.revisions.map((r) => [r.id, r.by])).toEqual([["u0", [someone]], ["r1", [someone]]]);
    // With no history at all, and a since the history has not got, the same.
    const none = pendingRevisions({ versions: [], review, markdown: "New.\n" });
    expect(none.revisions.map((r) => r.by)).toEqual([[someone], [someone]]);
    expect(none.changes.created).toBeNull();
    // Version 0 named apart, when the versions read start later.
    const later = pendingRevisions({ versions: [], review, markdown: "New.\n", first: { at: at(0), author: "Ada" } });
    expect(later.changes.created?.actor).toEqual({ name: "Ada", agent: false });
  });

  it("dates a run of removed blocks by the latest removal in it", () => {
    const doc = docWith("A.\n\nB.\n\nC.\n\nD.\n", [
      ["A.\n\nC.\n\nD.\n", { author: "Sam" }],
      ["A.\n\nD.\n", { author: "Ana" }],
    ]);
    expect(revisions(doc)).toMatchObject([{ id: "r1", was: "B.\n\nC.", at: new Date(at(2)).toISOString(), by: [{ name: "Sam" }, { name: "Ana" }] }]);
  });

  it("has none for a document with no review state, and marks a text rewritten whole like any other", () => {
    const p = pendingRevisions({ versions: [], review: null, markdown: BASE });
    expect(p).toMatchObject({ tracking: true, revisions: [], changes: { mode: "none", since: null, latest: null } });
    const doc = docWith(LONG, [["Nothing alike.\n\nAt all.\n\nHere.\n\nOr there.\n", { author: "Sam" }]]);
    expect(pending(doc).changes.mode).toBe("inline");
  });

  it("gives a removed run's whole markdown, and a loose list item without its trailing blank", () => {
    const text = "Keep.\n\n- one\n\n- two\n\nLast.\n";
    const doc = docWith(text, [["Keep.\n\n- two\n", { author: "Sam" }]]);
    expect(revisions(doc).map((r) => [r.id, r.was])).toEqual([
      ["r1", "- one"],
      ["r2", "Last."],
    ]);
  });
});

describe("startsAlike", () => {
  it("is for lines that begin with the same three words or more, half of the shorter one", () => {
    expect(startsAlike("Day one starts at ten.", "Day one starts at eleven, so that nobody has to travel.")).toBe(true);
    expect(startsAlike("It is late.", "It is a good idea to leave.")).toBe(false);
    expect(startsAlike("We have looked at two places near the lake.", "We have looked for a bus and there is none.")).toBe(false);
    expect(startsAlike("", "")).toBe(false);
  });
});

describe("similarity", () => {
  it("is 1 for the same words, 0 for none shared, and 1 for two empty texts", () => {
    expect(similarity("One two", "two one")).toBe(1);
    expect(similarity("One", "Two")).toBe(0);
    expect(similarity("", " ")).toBe(1);
    expect(similarity("a a b", "a b b")).toBeCloseTo(2 / 3);
  });
});

describe("textFingerprint", () => {
  it("is eight hex digits that change with the text", () => {
    expect(textFingerprint("")).toMatch(/^[0-9a-f]{8}$/);
    expect(textFingerprint("a")).not.toBe(textFingerprint("b"));
  });
});

describe("acceptRevisions", () => {
  it("takes a changed block into the accepted text, leaving the others pending", () => {
    const next = BASE.replace("One.", "One changed.").replace("Two.", "Two changed.");
    const doc = docWith(BASE, [[next, { author: "Sam" }]]);
    acceptRevisions(doc, ["u1", "u1"], null);
    expect(readReview(doc)?.accepted).toBe(BASE.replace("One.", "One changed."));
    expect(revisions(doc).map((r) => r.id)).toEqual(["u2"]);
    expect(getMarkdown(doc)).toBe(next);
  });

  it("places an added block before the next one it has, or at the end, and drops an accepted removal", () => {
    const next = "# Plan\n\nNew top.\n\nOne.\n\n- a\n- b\n- c\n";
    const doc = docWith(BASE, [[next, { author: "Sam" }]]);
    const ids = revisions(doc).map((r) => r.id);
    expect(ids).toEqual(["u1", "r3", "u5"]);
    acceptRevisions(doc, ids, null);
    expect(readReview(doc)?.accepted).toBe(next);
    expect(revisions(doc)).toEqual([]);
  });

  it("adds to an empty accepted text without a blank line on top", () => {
    const doc = createDoc("");
    checkpoint(doc, { author: "Yue" });
    setMarkdown(doc, "First.\n\nSecond.\n");
    checkpoint(doc, { author: "Sam" });
    acceptRevisions(doc, ["u1"], null);
    expect(readReview(doc)?.accepted).toBe("Second.\n");
    acceptRevisions(doc, ["u0"], null);
    expect(revisions(doc)).toEqual([]);
  });

  it("takes a removal of the only block, and of blocks at the end", () => {
    const doc = docWith("Only.\n", [["\n", { author: "Sam" }]]);
    acceptRevisions(doc, ["r0"], null);
    expect(readReview(doc)?.accepted).toBe("");
    const tail = docWith("A.\n\nB.\n\nC.\n", [["A.\n", { author: "Sam" }]]);
    acceptRevisions(tail, ["r1"], null);
    expect(readReview(tail)?.accepted).toBe("A.\n");
  });

  it("puts a new block where the text has it, before one removed after it, with a blank line between", () => {
    const doc = docWith("Old words.\n", [["Brand new.\n", { author: "Sam" }]]);
    acceptRevisions(doc, ["u0"], null);
    expect(readReview(doc)?.accepted).toBe("Brand new.\n\nOld words.\n");
  });

  it("adds a block above one whose change is accepted with it", () => {
    const doc = docWith("Alpha beta.\n", [["New top.\n\nAlpha beta gamma.\n", { author: "Sam" }]]);
    expect(revisions(doc).map((r) => r.id)).toEqual(["u0", "u1"]);
    acceptRevisions(doc, ["u1", "u0"], null);
    expect(readReview(doc)?.accepted).toBe("New top.\n\nAlpha beta gamma.\n");
  });

  it("keeps several blocks added side by side in their order", () => {
    const next = "# Plan\n\nOne.\n\nFirst new.\n\nSecond new.\n\nTwo.\n\n- a\n- b\n- c c\n- d d\n";
    const doc = docWith(BASE, [[next, { author: "Sam" }]]);
    acceptRevisions(doc, revisions(doc).map((r) => r.id), null);
    expect(readReview(doc)?.accepted).toBe(next);
    expect(revisions(doc)).toEqual([]);
  });

  it("accepts everything at once, from the latest version on", () => {
    const doc = docWith(BASE, [[BASE.replace("One.", "One more."), { author: "Sam" }]]);
    acceptRevisions(doc, "all", null);
    expect(readReview(doc)).toEqual({ accepted: getMarkdown(doc), since: 1, tracking: true });
  });

  it("refuses an id that names no revision", () => {
    const doc = docWith(BASE, [[BASE.replace("One.", "One more."), { author: "Sam" }]]);
    expect(() => acceptRevisions(doc, ["u9"], null)).toThrow(RevisionError);
    expect(() => acceptRevisions(doc, ["r1"], null)).toThrow(/No revision r1/);
    expect(() => acceptRevisions(doc, ["x"], null)).toThrow(RevisionError);
  });

  it("keeps the document's front matter on the accepted text", () => {
    const doc = docWith("---\na: 1\n---\nOne.\n", [["---\na: 2\n---\nOne more.\n", { author: "Sam" }]]);
    acceptRevisions(doc, ["u0"], null);
    expect(readReview(doc)?.accepted).toBe("---\na: 2\n---\nOne more.\n");
  });
});

describe("rejectRevisions", () => {
  it("takes a bullet left without its words as one revision, and puts them back", () => {
    const text = "- one red apple\n- two green pears\n- three\n";
    const next = "- one red apple\n- \n- three\n";
    const doc = docWith(text, [[next, { author: "Sam" }]]);
    expect(revisions(doc)).toMatchObject([{ id: "u1", kind: "changed", was: "- two green pears", now: "- " }]);
    rejectRevisions(doc, ["u1"], null);
    expect(getMarkdown(doc)).toBe(text);
    const kept = docWith(text, [[next, { author: "Sam" }]]);
    acceptRevisions(kept, ["u1"], null);
    expect(readReview(kept)?.accepted).toBe(next);
    expect(revisions(kept)).toEqual([]);
  });

  it("does not take a blank bullet for a line that is still there reworded, nor for a removed paragraph", () => {
    const moved = docWith("- one red apple\n- three\n", [["- \n- one red plum\n- three\n", { author: "Sam" }]]);
    expect(revisions(moved).map((r) => [r.id, r.kind])).toEqual([["u0", "added"], ["u1", "changed"]]);
    const para = docWith("A paragraph.\n\n- three\n", [["- \n- three\n", { author: "Sam" }]]);
    expect(revisions(para).map((r) => r.kind).sort()).toEqual(["added", "removed"]);
  });

  it("puts a whole run back as it was: reworded, added and removed lines together", () => {
    const text = "Top.\n\n- one red apple\n- two green pears\n- three\n\nLast words here.\n\nEnd.\n";
    const next = "Top.\n\n- one red plum\n- new x\n- new y\n- three\n\nEnd.\n";
    const doc = docWith(text, [[next, { author: "Sam" }]]);
    rejectRevisions(doc, revisions(doc).map((r) => r.id), null);
    expect(getMarkdown(doc)).toBe(text);
  });

  it("puts a paragraph back after a list item with a blank line, so it does not join the item", () => {
    const text = "- one red apple\n\nA paragraph.\n\nEnd.\n";
    const doc = docWith(text, [["- one red plum\n- new x\n\nEnd.\n", { author: "Sam" }]]);
    rejectRevisions(doc, revisions(doc).map((r) => r.id), null);
    expect(getMarkdown(doc)).toBe(text);
  });

  it("puts a changed block back, takes an added one out, and restores a removed one", () => {
    const next = "# Plan\n\nNew top.\n\nOne changed.\n\n- a\n- b\n";
    const doc = docWith(BASE, [[next, { author: "Sam" }]]);
    rejectRevisions(doc, [idOf(doc, (r) => r.kind === "added")], null);
    expect(getMarkdown(doc)).toBe("# Plan\n\nOne changed.\n\n- a\n- b\n");
    rejectRevisions(doc, [idOf(doc, (r) => r.kind === "removed")], null);
    expect(getMarkdown(doc)).toBe("# Plan\n\nOne changed.\n\nTwo.\n\n- a\n- b\n");
    rejectRevisions(doc, [idOf(doc, (r) => r.kind === "changed")], null);
    expect(getMarkdown(doc)).toBe(BASE);
    expect(revisions(doc)).toEqual([]);
  });

  it("restores blocks removed at the end, and takes out an added last block", () => {
    const doc = docWith("A.\n\nB.\n\nC.\n", [["A.\n", { author: "Sam" }]]);
    rejectRevisions(doc, ["r1"], null);
    expect(getMarkdown(doc)).toBe("A.\n\nB.\n\nC.\n");
    const added = docWith("A.\n", [["A.\n\nB.\n", { author: "Sam" }]]);
    rejectRevisions(added, ["u1"], null);
    expect(getMarkdown(added)).toBe("A.\n");
    const only = docWith("", [["New.\n", { author: "Sam" }]]);
    rejectRevisions(only, ["u0"], null);
    expect(getMarkdown(only)).toBe("");
  });

  it("writes the whole accepted text back for all, keeping the front matter as it is now", () => {
    const doc = docWith("---\na: 1\n---\nOne.\n", [["---\na: 2\n---\nOne more.\n\nDos.\n", { author: "Sam" }]]);
    rejectRevisions(doc, "all", null);
    expect(getMarkdown(doc)).toBe("---\na: 2\n---\nOne.\n");
  });
});

describe("ensureReview, setTracking and acceptedMarkdown", () => {
  it("starts the state for a document with none, accepting what it says now", () => {
    const doc = createDoc("Draft.\n");
    expect(acceptedMarkdown(doc, null)).toBe("Draft.\n");
    expect(ensureReview(doc)).toEqual({ accepted: "Draft.\n", since: 0, tracking: true });
    expect(ensureReview(doc)).toEqual(readReview(doc));
  });

  it("with tracking off, folds an edit into the accepted text and keeps pending revisions", () => {
    const doc = docWith(BASE, [[BASE.replace("One.", "One more."), { author: "Sam" }]]);
    setTracking(doc, false);
    expect(pending(doc).tracking).toBe(false);
    setMarkdown(doc, getMarkdown(doc).replace("# Plan", "# Plan v2"));
    checkpoint(doc, { author: "Ana" });
    expect(revisions(doc).map((r) => r.now)).toEqual(["One more."]);
    expect(acceptedMarkdown(doc, null)).toBe(BASE.replace("# Plan", "# Plan v2"));
    setTracking(doc, true);
    expect(readReview(doc)?.tracking).toBe(true);
  });
});

describe("applyAcceptedEdit", () => {
  const PLAN = "# Plan\n\nOne costs 5. Two is free.\n\nThree.\n";

  it("accepts the edit it makes, and nothing else that waits, in the same paragraph too", () => {
    const doc = docWith(PLAN, [[PLAN.replace("free", "paid").replace("Three", "Three more"), { author: "Sam" }]]);
    applyAcceptedEdit(doc, { quote: "costs 5", insert: "costs 9" });
    checkpoint(doc, { author: "Ana" });
    expect(getMarkdown(doc)).toBe("# Plan\n\nOne costs 9. Two is paid.\n\nThree more.\n");
    expect(acceptedMarkdown(doc, null)).toBe(PLAN.replace("costs 5", "costs 9"));
    expect(revisions(doc).map((r) => r.now)).toEqual(["One costs 9. Two is paid.", "Three more."]);
  });

  it("leaves the edit to be looked at when its passage was not accepted itself, or is said twice", () => {
    const changed = docWith(PLAN, [[PLAN.replace("costs 5", "costs 7"), { author: "Sam" }]]);
    applyAcceptedEdit(changed, { quote: "costs 7", insert: "costs 9" });
    expect(acceptedMarkdown(changed, null)).toBe(PLAN);
    const twice = createDoc("Five.\n\nFive.\n");
    applyAcceptedEdit(twice, { quote: "Five.", insert: "Six." });
    expect([getMarkdown(twice), acceptedMarkdown(twice, null)]).toEqual(["Six.\n\nFive.\n", "Five.\n\nFive.\n"]);
    expect(() => applyAcceptedEdit(twice, { quote: "Nine.", insert: "Ten." })).toThrow();
  });
});
