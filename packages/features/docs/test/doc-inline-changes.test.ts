// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { Editor } from "@tiptap/core";
import { docExtensions, markdownToDoc, type UnitChange } from "@markbase/shared/docs";
import { authorColor, chipLabel, DocInlineChanges, groupsOf, initialOf, namesOf, setChangeMarks } from "../src/ui/doc-inline-changes";

// The marks in the text for the revisions (track changes): struck and
// highlighted words, chips with Accept and Reject, collapsed removals. Decorations only,
// on a real editor; the text itself is never touched.

const MD = "---\ntype: spec\n---\n\n# API\n\nCharges go to POST /v2/checkout now.\n\n- one\n- two\n\nLast line.";

function editor(md = MD): Editor {
  const el = document.createElement("div");
  document.body.appendChild(el);
  return new Editor({ element: el, extensions: [...docExtensions, DocInlineChanges], content: markdownToDoc(md).toJSON() });
}

const claude = { name: "Jessie's Claude", agent: true };
const codex = { name: "Codex", agent: true };
const sam = { name: "Sam", agent: false };
const touch = (actor: typeof sam, text = "") => ({ version: 2, at: new Date().toISOString(), actor, text });
const unit = (over: Partial<UnitChange> & { index: number }): UnitChange => ({ kind: "changed", was: null, authors: [claude], edits: 1, churn: false, ...over });

const q = (ed: Editor, sel: string) => [...ed.view.dom.querySelectorAll(sel)];

describe("DocInlineChanges", () => {
  it("marks a changed line word by word, with a chip, and clears", () => {
    const ed = editor();
    expect(q(ed, ".doc-change")).toHaveLength(0);
    setChangeMarks(ed, { units: [unit({ index: 1, was: "Charges go to POST /v1/pay now." })], removed: [] });
    const [block] = q(ed, ".doc-change--changed");
    expect(block.textContent).toContain("Charges go to POST");
    // No colored bar: the block carries its kind alone, and the words show the change.
    expect((block as HTMLElement).getAttribute("style")).toBeNull();
    expect(q(ed, ".doc-change-del").map((n) => n.textContent)).toEqual(["/v1/pay "]);
    expect(q(ed, ".doc-change-ins").map((n) => n.textContent)).toEqual(["/v2/checkout "]);
    expect(q(ed, ".doc-change-chip summary")[0].textContent).toBe("CJessie's Claude · 1 line changed");
    // The document's own text is untouched.
    expect(ed.getText()).not.toContain("/v1/pay");
    setChangeMarks(ed, null);
    expect(q(ed, ".doc-change, .doc-change-del, .doc-change-chip")).toHaveLength(0);
    ed.destroy();
  });

  it("keeps only the bar on a line mostly rewritten, and marks added, format and churn", async () => {
    const ed = editor();
    const load = vi.fn(async () => [touch(codex, "2"), touch(claude, "too"), touch(codex, "")]);
    setChangeMarks(ed, {
      units: [
        unit({ index: 0, kind: "added", authors: [sam] }),
        unit({ index: 1, was: "Something else entirely here" }),
        unit({ index: 2, kind: "format", was: "one", authors: [codex] }),
        unit({ index: 3, was: "two more", churn: true, authors: [codex, claude], edits: 3 }),
      ],
      removed: [],
      history: load,
    });
    expect(q(ed, ".doc-change--added")).toHaveLength(1);
    expect(q(ed, ".doc-change--changed")).toHaveLength(2);
    expect(q(ed, ".doc-change-del, .doc-change-ins").map((n) => n.textContent)).toEqual(["more"]);
    expect(q(ed, ".doc-change--format")).toHaveLength(1);
    expect(q(ed, ".doc-change--churn")).toHaveLength(1);
    // Each run of the same people is one chip; the churned line has its own, and says so.
    const chips = q(ed, ".doc-change-chip");
    expect(chips.map((c) => c.querySelector("summary > span:last-child")?.textContent)).toEqual([
      "Sam · added",
      "Jessie's Claude · 1 line changed",
      "Codex · formatting",
      "Codex, Jessie's Claude · 3 edits",
    ]);
    expect(chips[3].classList.contains("doc-change-chip--churn")).toBe(true);
    expect(chips[3].querySelector(".doc-change-pop-note")?.textContent).toContain("back and forth");
    // The history: what was there before at once; the versions only once the chip opens, asked for once.
    const who = () => [...chips[3].querySelectorAll(".doc-change-history-row")].map((r) => r.querySelector(".doc-change-history-who")?.textContent ?? r.textContent);
    expect(who()).toEqual(["Before"]);
    expect(load).not.toHaveBeenCalled();
    const open = (d: Element) => {
      (d as HTMLDetailsElement).open = true;
      d.dispatchEvent(new Event("toggle"));
    };
    open(chips[3]);
    expect(who()).toEqual(["Before", "Loading…"]);
    await vi.waitFor(() => expect(who()).toEqual(["Before", "v2 · Codex", "v2 · Jessie's Claude", "v2 · Codex"]));
    open(chips[3]);
    (chips[3] as HTMLDetailsElement).open = false;
    chips[3].dispatchEvent(new Event("toggle"));
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith(3);
    // A list item's chip sits after its words, inside its line.
    expect(chips[3].closest("p")).not.toBeNull();
    ed.destroy();
  });

  it("says when the history could not come, and opens with what the reader saw alone without a loader", async () => {
    const ed = editor();
    setChangeMarks(ed, { units: [unit({ index: 1, was: "Old" })], removed: [], history: async () => Promise.reject(new Error("offline")) });
    const [failing] = q(ed, ".doc-change-chip") as HTMLDetailsElement[];
    failing.open = true;
    failing.dispatchEvent(new Event("toggle"));
    await vi.waitFor(() => expect(failing.querySelector(".doc-change-history-wait")?.textContent).toContain("Couldn't load"));
    setChangeMarks(ed, { units: [unit({ index: 1, was: "Old", edits: 2 })], removed: [] });
    const [plain] = q(ed, ".doc-change-chip") as HTMLDetailsElement[];
    plain.open = true;
    plain.dispatchEvent(new Event("toggle"));
    expect(plain.querySelectorAll(".doc-change-history-row")).toHaveLength(1);
    ed.destroy();
  });

  it("collapses removed lines before a unit, and at the very end", () => {
    const ed = editor();
    setChangeMarks(ed, {
      units: [],
      removed: [
        { before: 1, texts: ["Gone."], authors: [codex], at: "" },
        { before: 9, texts: ["", "Also gone."], authors: [sam, codex, claude], at: "" },
      ],
    });
    const markers = q(ed, ".doc-change-removed");
    expect(markers.map((m) => m.querySelector("summary")?.textContent)).toEqual([
      "1 line removed by Codex",
      "2 lines removed by Sam, Codex +1",
    ]);
    expect([...markers[1].querySelectorAll("del")].map((d) => d.textContent)).toEqual(["(empty line)", "Also gone."]);
    expect(markers[1].nextSibling).toBeNull();
    // Clicks on a marker or a chip are theirs (they open), not the editor's.
    const md = () => new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    for (const m of markers) m.querySelector("summary")!.dispatchEvent(md());
    // Typing keeps the marks: they follow the text until the next answer.
    ed.commands.insertContentAt(1, "Hi ");
    expect(q(ed, ".doc-change-removed")).toHaveLength(2);
    setChangeMarks(ed, { units: [unit({ index: 0, kind: "added" })], removed: [] });
    q(ed, ".doc-change-chip summary")[0].dispatchEvent(md());
    ed.destroy();
  });

  it("puts struck words in an empty line at its start, and a chip after an empty unit", () => {
    const ed = editor("Text.\n\n- \n");
    setChangeMarks(ed, { units: [unit({ index: 1, was: "Old item", edits: 1 })], removed: [] });
    expect(q(ed, ".doc-change-del").map((n) => n.textContent)).toEqual(["Old item"]);
    expect(q(ed, ".doc-change-chip")).toHaveLength(1);
    // A change nobody is credited with is marked in no color of anyone's.
    setChangeMarks(ed, { units: [unit({ index: 0, kind: "added", authors: [], edits: 1 })], removed: [{ before: 1, texts: ["x"], authors: [], at: "" }] });
    expect(q(ed, ".doc-change--added")).toHaveLength(1);
    ed.destroy();
  });

  it("offers Accept and Reject for each revision in a chip, held while one is on its way", async () => {
    const ed = editor();
    const pending: (() => void)[] = [];
    const review = vi.fn((_way: "accept" | "reject", _ids: string[]) => new Promise<void>((r) => pending.push(r)));
    setChangeMarks(ed, { units: [unit({ index: 1, was: "Old" }), unit({ index: 2, was: "one" })], removed: [], review });
    const [chipEl] = q(ed, ".doc-change-chip");
    const rows = [...chipEl.querySelectorAll(".doc-change-review")];
    expect(rows).toHaveLength(2);
    const buttons = (row: Element) => [...row.querySelectorAll("button")] as HTMLButtonElement[];
    expect(buttons(rows[0]).map((b) => [b.className, b.textContent, b.type])).toEqual([
      ["doc-change-review-accept", "Accept", "button"],
      ["doc-change-review-reject", "Reject", "button"],
    ]);
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    rows[0].querySelector(".doc-change-review-accept")!.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(review).toHaveBeenLastCalledWith("accept", ["u1"]);
    expect(buttons(rows[0]).every((b) => b.disabled)).toBe(true);
    // Only its own row waits.
    expect(buttons(rows[1]).some((b) => b.disabled)).toBe(false);
    (rows[1].querySelector(".doc-change-review-reject") as HTMLButtonElement).click();
    expect(review).toHaveBeenLastCalledWith("reject", ["u2"]);
    pending[0]();
    await vi.waitFor(() => expect(buttons(rows[0]).every((b) => !b.disabled)).toBe(true));
    expect(buttons(rows[1]).every((b) => b.disabled)).toBe(true);
    pending[1]();
    await vi.waitFor(() => expect(buttons(rows[1]).every((b) => !b.disabled)).toBe(true));
    ed.destroy();
  });

  it("offers Accept and Reject for removed lines, before a unit and at the very end", () => {
    const ed = editor();
    const review = vi.fn(async () => {});
    setChangeMarks(ed, {
      units: [],
      removed: [
        { before: 1, texts: ["Gone."], authors: [codex], at: "" },
        { before: 9, texts: ["Also gone."], authors: [sam], at: "" },
      ],
      review,
    });
    const markers = q(ed, ".doc-change-removed");
    expect(markers.map((m) => m.querySelectorAll(".doc-change-removed-body .doc-change-review button").length)).toEqual([2, 2]);
    (markers[0].querySelector(".doc-change-review-reject") as HTMLButtonElement).click();
    expect(review).toHaveBeenLastCalledWith("reject", ["r1"]);
    (markers[1].querySelector(".doc-change-review-accept") as HTMLButtonElement).click();
    expect(review).toHaveBeenLastCalledWith("accept", ["r9"]);
    ed.destroy();
  });

  it("shows no Accept or Reject without a way to review", () => {
    const ed = editor();
    setChangeMarks(ed, { units: [unit({ index: 1, was: "Old" })], removed: [{ before: 2, texts: ["x"], authors: [sam], at: "" }] });
    expect(q(ed, ".doc-change-review")).toHaveLength(0);
    ed.destroy();
  });

  it("marks nothing for an empty list of changes", () => {
    const ed = editor();
    setChangeMarks(ed, { units: [], removed: [] });
    expect(q(ed, ".doc-change")).toHaveLength(0);
    ed.destroy();
  });
});

describe("chip words and colors", () => {
  it("names authors, two then a count", () => {
    expect(namesOf([sam])).toBe("Sam");
    expect(namesOf([sam, codex])).toBe("Sam, Codex");
    expect(namesOf([sam, codex, claude])).toBe("Sam, Codex +1");
  });

  it("takes an agent's initial from the agent, not its owner", () => {
    expect(initialOf(claude)).toBe("C");
    expect(initialOf(sam)).toBe("S");
    expect(initialOf({ name: " ", agent: false })).toBe("?");
  });

  it("gives a name the same color every time", () => {
    expect(authorColor("Sam")).toBe(authorColor("Sam"));
    expect(authorColor("")).toMatch(/^#/);
  });

  it("says how many changes a group has", () => {
    expect(chipLabel([unit({ index: 0 }), unit({ index: 1 })])).toBe("Jessie's Claude · 2 changes");
  });

  it("groups neighbors by the same people, never a churned line", () => {
    const groups = groupsOf([unit({ index: 3 }), unit({ index: 0 }), unit({ index: 1 }), unit({ index: 2, authors: [sam] }), unit({ index: 4, churn: true }), unit({ index: 5 })]);
    expect(groups.map((g) => g.map((u) => u.index))).toEqual([[0, 1], [2], [3], [4], [5]]);
  });
});
