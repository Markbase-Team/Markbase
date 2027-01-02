// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { Editor } from "@tiptap/core";
import { docExtensions, markdownToDoc, type UnitChange } from "@markbase/shared/docs";
import { authorColor, chipLabel, DocInlineChanges, initialOf, namesOf, runsOf, setChangeMarks } from "../src/ui/doc-inline-changes";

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
/** Open a chip as a click does: closed first, so one already open says it opened again. */
const open = async (chip: Element) => {
  const details = chip as HTMLDetailsElement;
  if (details.open) {
    details.open = false;
    await new Promise((r) => setTimeout(r));
  }
  details.open = true;
};
/** In the text itself, not on a chip's panel. */
const inText = (ed: Editor, sel: string) => q(ed, sel).filter((n) => !n.closest(".doc-change-pop"));

describe("DocInlineChanges", () => {
  it("marks a changed line word by word, with a chip, and clears", () => {
    const ed = editor();
    expect(q(ed, ".doc-change")).toHaveLength(0);
    setChangeMarks(ed, { units: [unit({ index: 1, was: "Charges go to POST /v1/pay now." })], removed: [] });
    const [block] = q(ed, ".doc-change--changed");
    expect(block.textContent).toContain("Charges go to POST");
    // No colored bar: the block carries its kind alone, and the words show the change.
    expect((block as HTMLElement).getAttribute("style")).toBeNull();
    expect(inText(ed, ".doc-change-del").map((n) => n.textContent)).toEqual(["/v1/pay "]);
    expect(inText(ed, ".doc-change-ins").map((n) => n.textContent)).toEqual(["/v2/checkout "]);
    expect(q(ed, ".doc-change-chip summary")[0].textContent).toBe("CJessie's Claude · changed");
    // In a narrow table cell the words are cut short, and the tooltip has them whole.
    expect(q(ed, ".doc-change-chip summary")[0].getAttribute("title")).toBe("Jessie's Claude · changed");
    // The document's own text is untouched.
    expect(ed.getText()).not.toContain("/v1/pay");
    setChangeMarks(ed, null);
    expect(q(ed, ".doc-change, .doc-change-del, .doc-change-chip")).toHaveLength(0);
    ed.destroy();
  });

  it("marks a line whose words all changed like any other, and marks added, format and churn", async () => {
    const ed = editor();
    const load = vi.fn(async (_index: number) => [touch(codex, "2"), touch(claude, "too"), touch(codex, "")]);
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
    expect(inText(ed, ".doc-change-del, .doc-change-ins").map((n) => n.textContent)).toEqual(["Something else entirely here", "Charges go to POST /v2/checkout now.", "more"]);
    expect(q(ed, ".doc-change--format")).toHaveLength(1);
    expect(q(ed, ".doc-change--churn")).toHaveLength(1);
    // Each changed line has its own chip; the churned one says so.
    const chips = q(ed, ".doc-change-chip");
    expect(chips.map((c) => c.querySelector("summary > span:last-child")?.textContent)).toEqual([
      "Sam · added",
      "Jessie's Claude · changed",
      "Codex · formatting",
      "Codex, Jessie's Claude · changed",
    ]);
    expect(chips[3].classList.contains("doc-change-chip--churn")).toBe(true);
    expect(chips[3].querySelector(".doc-change-pop-note")?.textContent).toContain("back and forth");
    // The panel says only what the text leaves out: new formatting.
    expect(load).not.toHaveBeenCalled();
    for (const c of chips) {
      await open(c);
      await vi.waitFor(() => expect(c.querySelector(".doc-change-history-text")).not.toBeNull());
    }
    expect(chips.map((c) => c.querySelector(".doc-change-pop-what")?.textContent ?? null)).toEqual([
      null,
      null,
      "Same words, new formatting.",
      null,
    ]);
    // The versions come when the panel opens, asked for once; History hides them.
    const who = () => [...chips[3].querySelectorAll(".doc-change-history-row")].map((r) => r.querySelector(".doc-change-history-who")?.textContent ?? r.textContent);
    const toggle = chips[3].querySelector(".doc-change-history-toggle") as HTMLButtonElement;
    const list = chips[3].querySelector(".doc-change-history") as HTMLElement;
    expect(list.hidden).toBe(false);
    await vi.waitFor(() => expect(who()).toEqual(["v2 · Codex", "v2 · Jessie's Claude", "v2 · Codex"]));
    toggle.click();
    expect(list.hidden).toBe(true);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    toggle.click();
    expect(list.hidden).toBe(false);
    await open(chips[3]);
    expect(load.mock.calls).toEqual([[0], [1], [2], [3]]);
    // A list item's chip sits after its words, inside its line.
    expect(chips[3].closest("p")).not.toBeNull();
    ed.destroy();
  });

  it("keeps a table's marks however much of it changed", () => {
    const ed = editor("| Source | Today |\n| --- | --- |\n| Search | About 40 |\n| Logs | Not set up |\n");
    const was = ["Source", "Today", "Search", "About 35", "Forums", "Nobody collects these yet, by hand or otherwise", "Mail", "Arrives each week and is read by nobody at all", "Logs", "Worth doing"].join("\n");
    setChangeMarks(ed, { units: [unit({ index: 0, was, edits: 4 })], removed: [] });
    const struck = inText(ed, ".doc-change-del").map((n) => n.textContent).join(" ");
    for (const gone of ["35", "Forums", "Nobody collects", "Arrives each week", "Worth doing"]) expect(struck).toContain(gone);
    const added = inText(ed, ".doc-change-ins").map((n) => n.textContent).join(" ");
    for (const put of ["40", "Not set up"]) expect(added).toContain(put);
    ed.destroy();
  });

  it("says when the history could not come, asks again the next time, and has no History without a loader", async () => {
    const ed = editor();
    const load = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue([touch(codex, "Older")]);
    setChangeMarks(ed, { units: [unit({ index: 1, was: "Old" })], removed: [], history: load });
    const [panel] = q(ed, ".doc-change-chip");
    await open(panel);
    await vi.waitFor(() => expect(q(ed, ".doc-change-history-wait")[0]?.textContent).toContain("Couldn't load"));
    await open(panel);
    await vi.waitFor(() => expect(q(ed, ".doc-change-history-text").map((n) => n.textContent)).toEqual(["Older"]));
    expect(q(ed, ".doc-change-history-wait")).toHaveLength(0);
    setChangeMarks(ed, { units: [unit({ index: 1, was: "Old", edits: 2 })], removed: [] });
    expect(q(ed, ".doc-change-history-toggle")).toHaveLength(0);
    ed.destroy();
  });

  it("puts one line above a run, with Accept all and Reject all for it, and leaves the name off its chips", async () => {
    const ed = editor();
    const review = vi.fn(async () => {});
    setChangeMarks(ed, {
      units: [unit({ index: 1, was: "Old" }), unit({ index: 2, was: "one more" }), unit({ index: 4, was: "x", authors: [sam] })],
      removed: [{ before: 2, texts: ["Gone."], authors: [claude], at: "" }],
      review,
    });
    const [head, ...more] = q(ed, ".doc-change-run");
    expect(more).toHaveLength(0);
    expect(head.querySelector(".doc-change-run-who")?.textContent).toBe("CJessie's Claude · 3 changes");
    // Above the run's first line.
    expect(head.nextElementSibling?.classList.contains("doc-change")).toBe(true);
    expect(q(ed, ".doc-change-chip summary").map((n) => n.textContent)).toEqual(["Changed", "Changed", "SSam · changed"]);
    const [accept, reject] = [...head.querySelectorAll("button")];
    expect([accept.textContent, reject.textContent]).toEqual(["Accept all 3", "Reject all 3"]);
    accept.click();
    expect(review).toHaveBeenLastCalledWith("accept", ["u1", "r2", "u2"]);
    await vi.waitFor(() => expect(reject.disabled).toBe(false));
    reject.click();
    expect(review).toHaveBeenLastCalledWith("reject", ["u1", "r2", "u2"]);
    ed.destroy();
  });

  it("puts the line above a run that starts with removed lines over them", () => {
    const ed = editor();
    setChangeMarks(ed, { units: [unit({ index: 1, kind: "added" })], removed: [{ before: 1, texts: ["Gone."], authors: [claude], at: "" }] });
    const [head] = q(ed, ".doc-change-run");
    expect(head.nextElementSibling?.classList.contains("doc-change-removed")).toBe(true);
    // Nobody to review: the line says who, and offers nothing.
    expect(head.querySelectorAll("button")).toHaveLength(0);
    ed.destroy();
  });

  it("shows a reworded line once, in the text, a nested line on its own", async () => {
    const ed = editor("- Dream release\n  - Conflicts feature\n  - Tracked changes now\n");
    setChangeMarks(ed, { units: [unit({ index: 0, was: "Dream release\nConflicts feature\nTracked edits now" })], removed: [] });
    expect(q(ed, ".doc-change-del").map((n) => n.textContent)).toEqual(["edits "]);
    expect(q(ed, ".doc-change-ins").map((n) => n.textContent)).toEqual(["changes "]);
    expect(q(ed, ".doc-change-pop-what")).toHaveLength(0);
    // No word differs, so no word is marked: the panel says why the line is.
    setChangeMarks(ed, { units: [unit({ index: 0, was: "Dream release Conflicts feature\nTracked changes now" })], removed: [] });
    expect(q(ed, ".doc-change-del, .doc-change-ins")).toHaveLength(0);
    await open(q(ed, ".doc-change-chip")[0]);
    await vi.waitFor(() => expect(q(ed, ".doc-change-pop-what")).toHaveLength(1));
    expect(q(ed, ".doc-change-pop-what").map((n) => n.textContent)).toEqual(["Only the spacing changed."]);
    ed.destroy();
  });

  it("says what the line says when it is opened, and is not drawn again while it is typed in", async () => {
    const ed = editor();
    setChangeMarks(ed, { units: [unit({ index: 1, was: "Hi  Charges go to POST /v2/checkout now." })], removed: [] });
    const [chip] = q(ed, ".doc-change-chip");
    ed.commands.insertContentAt(ed.state.doc.child(0).nodeSize + ed.state.doc.child(1).nodeSize + 1, "Hi ");
    expect(q(ed, ".doc-change-chip")[0]).toBe(chip);
    await open(chip);
    await vi.waitFor(() => expect(chip.querySelector(".doc-change-pop-what")?.textContent).toBe("Only the spacing changed."));
    ed.destroy();
  });

  it("takes marks that come before the text does", async () => {
    const ed = editor("");
    setChangeMarks(ed, { units: [unit({ index: 0, was: "Something else" }), unit({ index: 1, was: "old" })], removed: [] });
    ed.commands.setContent(markdownToDoc("A new line.\n\nold and more\n").toJSON());
    const chips = q(ed, ".doc-change-chip");
    expect(chips.map((c) => c.querySelector("summary")?.textContent)).toEqual(["Changed", "Changed"]);
    expect(inText(ed, ".doc-change-del, .doc-change-ins").map((n) => n.textContent)).toEqual(["Something else", "A new line.", "and more"]);
    ed.destroy();
  });

  it("closes an open chip on a click elsewhere or Escape, not on one inside it", async () => {
    const ed = editor();
    setChangeMarks(ed, { units: [unit({ index: 1, was: "Old" })], removed: [], review: async () => {} });
    const chip = q(ed, ".doc-change-chip")[0] as HTMLDetailsElement;
    const settled = () => new Promise((r) => setTimeout(r));
    await open(chip);
    await settled();
    chip.querySelector(".doc-change-pop")!.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    expect(chip.open).toBe(true);
    document.body.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    expect(chip.open).toBe(false);
    await settled();
    await open(chip);
    await settled();
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
    expect(chip.open).toBe(true);
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(chip.open).toBe(false);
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
    expect(inText(ed, ".doc-change-del").map((n) => n.textContent)).toEqual(["Old item"]);
    // Both on the bullet's own line, which reads as removed.
    expect(q(ed, "li > p > .doc-change-del, li > p > .doc-change-chip")).toHaveLength(2);
    expect(q(ed, ".doc-change-chip summary > span:last-child").map((n) => n.textContent)).toEqual(["Jessie's Claude · removed"]);
    // A change nobody is credited with is marked in no color of anyone's.
    setChangeMarks(ed, { units: [unit({ index: 0, kind: "added", authors: [], edits: 1 })], removed: [{ before: 1, texts: ["x"], authors: [], at: "" }] });
    expect(q(ed, ".doc-change--added")).toHaveLength(1);
    ed.destroy();
  });

  it("offers Accept and Reject for each line in its own chip, held while one is on its way", async () => {
    const ed = editor();
    const pending: (() => void)[] = [];
    const review = vi.fn((_way: "accept" | "reject", _ids: string[]) => new Promise<void>((r) => pending.push(r)));
    setChangeMarks(ed, { units: [unit({ index: 1, was: "Old" }), unit({ index: 2, was: "one" })], removed: [], review });
    const rows = q(ed, ".doc-change-chip .doc-change-review");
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
    // A team has one color.
    expect(authorColor("🟥 Blaze 01")).toBe(authorColor("🟥 Blaze 07"));
    expect(authorColor("🟥 Blaze 01")).not.toBe(authorColor("🟦 Tide 01"));
  });

  it("says what happened to a line, with the name unless the run above has it", () => {
    expect(chipLabel(unit({ index: 0, edits: 4 }), false)).toBe("Jessie's Claude · changed");
    expect(chipLabel(unit({ index: 0, kind: "added" }), false, true)).toBe("Added");
    expect(chipLabel(unit({ index: 0, kind: "format" }), false, true)).toBe("Formatting");
    expect(chipLabel(unit({ index: 0, was: "Gone" }), true, true)).toBe("Removed");
  });

  it("makes runs of neighbors by the same people, removed lines between them too, never a churned line", () => {
    const gone = (before: number, authors = [claude]) => ({ before, texts: ["x"], authors, at: "" });
    const ids = (units: UnitChange[], removed: ReturnType<typeof gone>[] = []) => runsOf({ units, removed }).map((r) => r.ids);
    expect(ids([unit({ index: 3 }), unit({ index: 0 }), unit({ index: 1 }), unit({ index: 2, authors: [sam] }), unit({ index: 4, churn: true }), unit({ index: 5 })])).toEqual([["u0", "u1"], ["u2"], ["u3"], ["u4"], ["u5"]]);
    expect(ids([unit({ index: 1 }), unit({ index: 2 })], [gone(1), gone(2), gone(3)])).toEqual([["r1", "u1", "r2", "u2", "r3"]]);
    // Someone else's removal between two lines, or a line nobody changed, ends the run.
    expect(ids([unit({ index: 1 }), unit({ index: 2 })], [gone(2, [codex])])).toEqual([["u1"], ["r2"], ["u2"]]);
    expect(ids([unit({ index: 1 })], [gone(3)])).toEqual([["u1"], ["r3"]]);
  });
});
