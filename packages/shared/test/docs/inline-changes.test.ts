import { describe, expect, it } from "vitest";
import { baselineOf, changeAuthors, changesFor, inlineChanges, lastPersonVersion, lineHistory, unitText, type InlineChanges } from "../../src/docs/inline-changes";
import { markdownToDoc } from "../../src/docs/markdown";
import type { TimelineVersion } from "../../src/docs/doc-events";

const at = (n: number) => Date.parse("2026-12-10T09:00:00Z") + n * 60_000;
const v = (index: number, content: string, who: { author?: string; agents?: string[] } = { author: "Jessie" }): TimelineVersion => ({ index, at: at(index), content, ...who });

const BASE = "# Checkout\n\nCharges go to POST /v1/pay.\n\nKeep the key.\n\n- one\n- two\n";

describe("inlineChanges", () => {
  it("is new when the reader has no baseline, and nothing when there is no history", () => {
    const c = inlineChanges({ versions: [v(0, BASE, { author: "Jessie", agents: ["claude"] })], since: null, markdown: BASE });
    expect(c.mode).toBe("new");
    expect(c.created).toEqual({ actor: { name: "Jessie's Claude", agent: true }, at: new Date(at(0)).toISOString() });
    expect(c.units).toEqual([]);
    expect(inlineChanges({ versions: [], since: null, markdown: BASE }).mode).toBe("none");
    expect(inlineChanges({ versions: [], since: null, markdown: BASE }).created).toBeNull();
  });

  it("is nothing for a baseline the history does not have, or no change", () => {
    expect(inlineChanges({ versions: [v(0, BASE)], since: 7, markdown: BASE }).mode).toBe("none");
    const same = inlineChanges({ versions: [v(0, BASE)], since: 0, markdown: BASE });
    expect(same).toMatchObject({ mode: "none", since: 0, latest: 0, units: [], removed: [], total: 6 });
  });

  it("marks a changed line with what it was, who, and an added line", () => {
    const v1 = BASE.replace("/v1/pay", "/v2/checkout").replace("Keep the key.\n", "Keep the key.\n\nUse a signed token.\n");
    const c = inlineChanges({ versions: [v(0, BASE), v(1, v1, { author: "Jessie", agents: ["claude"] })], since: 0, markdown: v1 });
    expect(c.mode).toBe("inline");
    expect(c.units.map((u) => [u.index, u.kind, u.was])).toEqual([
      [1, "changed", "Charges go to POST /v1/pay."],
      [3, "added", null],
    ]);
    expect(c.units[0].authors).toEqual([{ name: "Jessie's Claude", agent: true }]);
    expect(c.units[0].edits).toBe(1);
    // The history is not in the answer; it comes when asked, for one line.
    expect(lineHistory({ versions: [v(0, BASE), v(1, v1, { author: "Jessie", agents: ["claude"] })], since: 0, markdown: v1 }, 1)).toEqual({
      was: "Charges go to POST /v1/pay.",
      history: [{ version: 1, at: new Date(at(1)).toISOString(), actor: { name: "Jessie's Claude", agent: true }, text: "Charges go to POST /v2/checkout." }],
    });
    // A line with no changes, or no baseline, has none.
    expect(lineHistory({ versions: [v(0, BASE), v(1, v1)], since: 0, markdown: v1 }, 0)).toBeNull();
    expect(lineHistory({ versions: [v(0, BASE)], since: null, markdown: BASE }, 0)).toBeNull();
    expect(lineHistory({ versions: [v(0, BASE)], since: 7, markdown: BASE }, 0)).toBeNull();
    expect(c.units[0].churn).toBe(false);
  });

  it("shows many versions of one line as one net change, with its history and churn", () => {
    const a = BASE.replace("/v1/pay", "/v2/pay");
    const b = BASE.replace("/v1/pay", "/v1/pay now");
    const d = BASE.replace("/v1/pay", "/v2/checkout");
    const input = {
      versions: [v(0, BASE), v(1, a, { agents: ["codex"] }), v(2, b, { agents: ["claude"] }), v(3, d, { agents: ["claude"] })],
      since: 0,
      markdown: d,
    };
    const c = inlineChanges(input);
    expect(c.units).toHaveLength(1);
    const u = c.units[0];
    expect(u.was).toBe("Charges go to POST /v1/pay.");
    expect(u.edits).toBe(3);
    expect(lineHistory(input, u.index)!.history.map((h) => [h.version, h.actor.name, h.text])).toEqual([
      [1, "Codex", "Charges go to POST /v2/pay."],
      [2, "Claude", "Charges go to POST /v1/pay now."],
      [3, "Claude", "Charges go to POST /v2/checkout."],
    ]);
    expect(u.authors.map((a) => a.name)).toEqual(["Codex", "Claude"]);
    expect(u.churn).toBe(true);
  });

  it("marks nothing for a line edited and put back", () => {
    const a = BASE.replace("/v1/pay", "/v2/pay");
    const c = inlineChanges({ versions: [v(0, BASE), v(1, a), v(2, BASE)], since: 0, markdown: BASE });
    expect(c.mode).toBe("none");
  });

  it("marks a formatting-only change as format", () => {
    const bold = BASE.replace("Keep the key.", "Keep the **key**.");
    const c = inlineChanges({ versions: [v(0, BASE), v(1, bold, { author: "Sam" })], since: 0, markdown: bold });
    expect(c.units.map((u) => [u.index, u.kind])).toEqual([[2, "format"]]);
  });

  it("collapses removed lines into one run before the next unit, or at the end", () => {
    const gone = BASE.replace("Keep the key.\n\n", "");
    const c = inlineChanges({ versions: [v(0, BASE), v(1, gone, { author: "Sam" })], since: 0, markdown: gone });
    expect(c.removed).toEqual([{ before: 2, texts: ["Keep the key."], authors: [{ name: "Sam", agent: false }], at: new Date(at(1)).toISOString() }]);
    const tail = BASE.replace("- one\n- two\n", "- one\n");
    const t = inlineChanges({ versions: [v(0, BASE), v(1, tail)], since: 0, markdown: tail });
    expect(t.removed.map((r) => [r.before, r.texts])).toEqual([[4, ["two"]]]);
  });

  it("keeps a removal anchored when the unit after it changes or goes too", () => {
    const one = BASE.replace("Keep the key.\n\n", "");
    const two = one.replace("- one\n", "- uno\n");
    const three = two.replace("- uno\n", "");
    const c = inlineChanges({ versions: [v(0, BASE), v(1, one), v(2, two), v(3, three)], since: 0, markdown: three });
    expect(c.removed.map((r) => [r.before, r.texts])).toEqual([[2, ["Keep the key.", "one"]]]);
    // A removal at the end stays at the end as more versions come.
    const end = BASE.replace("- two\n", "");
    const after = end.replace("# Checkout", "# Checkout v2");
    const e = inlineChanges({ versions: [v(0, BASE), v(1, end), v(2, after)], since: 0, markdown: after });
    expect(e.removed.map((r) => [r.before, r.texts])).toEqual([[4, ["two"]]]);
    // A text that ends in a paragraph has no empty one after it: the removal is at the very end.
    const plain = "# T\n\nA.\n\nB.\n";
    const cut = "# T\n\nA.\n";
    const cut2 = "# T v2\n\nA.\n";
    const p = inlineChanges({ versions: [v(0, plain), v(1, cut), v(2, cut2)], since: 0, markdown: cut2 });
    expect(p.removed.map((r) => [r.before, r.texts])).toEqual([[p.total, ["B."]]]);
  });

  it("forgets a line added and removed again since the baseline", () => {
    const added = BASE + "\nTemporary.\n";
    const c = inlineChanges({ versions: [v(0, BASE), v(1, added), v(2, BASE)], since: 0, markdown: BASE });
    expect(c).toMatchObject({ mode: "none", removed: [] });
  });

  it("reads as a rewrite when most of it changed", () => {
    const fresh = "# Other\n\nA.\n\nB.\n\n- x\n- y\n";
    const c = inlineChanges({ versions: [v(0, BASE), v(1, fresh, { agents: ["claude"] })], since: 0, markdown: fresh });
    expect(c.mode).toBe("rewrite");
    expect(c.total).toBe(6);
  });

  it("gives the same answer from parsed versions it keeps, and after letting the oldest go", () => {
    const texts = Array.from({ length: 600 }, (_, i) => `Line ${i}.\n`);
    const versions = texts.map((t, i) => v(i, t));
    const first = inlineChanges({ versions, since: 0, markdown: texts[599] });
    expect(first.units.map((u) => [u.was, u.edits])).toEqual([["Line 0.", 599]]);
    // Asked again: the same, from what it kept, and once more after the oldest were let go.
    expect(inlineChanges({ versions, since: 0, markdown: texts[599] })).toEqual(first);
    expect(inlineChanges({ versions: versions.slice(0, 2), since: 0, markdown: texts[1] }).units[0].edits).toBe(1);
  });

  it("credits text not yet in the history to whoever wrote last", () => {
    const typed = BASE.replace("Keep the key.", "Keep the key safe.");
    const c = inlineChanges({ versions: [v(0, BASE), v(1, BASE, { author: "Sam" })], since: 0, markdown: typed });
    expect(c.units[0].authors).toEqual([{ name: "Sam", agent: false }]);
    expect(lineHistory({ versions: [v(0, BASE), v(1, BASE, { author: "Sam" })], since: 0, markdown: typed }, c.units[0].index)!.history[0].version).toBe(2);
    const fromBaseline = inlineChanges({ versions: [v(0, BASE, { author: "Ana" })], since: 0, markdown: typed });
    expect(fromBaseline.units[0].authors).toEqual([{ name: "Ana", agent: false }]);
  });
});

describe("baselineOf", () => {
  const versions = [v(0, BASE, { author: "Jessie" }), v(1, BASE, { author: "Sam" }), v(2, BASE, { author: "Jessie", agents: ["claude"] })];
  const check = { version: 0, name: "Leo" };

  it("starts from the version asked, else the last check", () => {
    expect(baselineOf({ asked: 2, check, versions })).toEqual({ since: 2, from: { kind: "visit" } });
    expect(baselineOf({ asked: null, check, versions })).toEqual({ since: 0, from: { kind: "check", name: "Leo" } });
    expect(baselineOf({ asked: "check", check, versions })).toEqual({ since: 0, from: { kind: "check", name: "Leo" } });
  });

  it("without a check, starts from the last edit a person made alone, unless only the check was asked for", () => {
    expect(baselineOf({ asked: null, check: null, versions })).toEqual({ since: 1, from: { kind: "person", name: "Sam" } });
    expect(baselineOf({ asked: "check", check: null, versions })).toEqual({ since: null, from: null });
    const agentsOnly = [v(0, BASE, { agents: ["claude"] })];
    expect(baselineOf({ asked: null, check: null, versions: agentsOnly })).toEqual({ since: null, from: null });
  });

  it("finds the last version no agent had a hand in", () => {
    expect(lastPersonVersion(versions)?.index).toBe(1);
    expect(lastPersonVersion([v(0, BASE, { author: "Jessie", agents: [] })])?.index).toBe(0);
    expect(lastPersonVersion([])).toBeNull();
  });

  it("is carried on the changes", () => {
    const c = inlineChanges({ versions, since: 1, from: { kind: "person", name: "Sam" }, markdown: BASE });
    expect(c.from).toEqual({ kind: "person", name: "Sam" });
    expect(inlineChanges({ versions, since: null, markdown: BASE }).from).toBeNull();
  });
});

describe("unitText", () => {
  it("joins a unit's text nodes with nothing between, and is empty without children", () => {
    const doc = markdownToDoc("- **bold** and `code`\n");
    let text = "";
    doc.descendants((n) => {
      if (n.type.name === "listItem") text = unitText(n);
    });
    expect(text).toBe("bold and code");
    expect(unitText({ type: { name: "x" }, nodeSize: 1, toJSON: () => null })).toBe("");
    expect(unitText({ type: { name: "x" }, nodeSize: 1, toJSON: () => null, descendants: (each) => void each({ isText: true }) })).toBe("");
  });
});

describe("changesFor", () => {
  const base: InlineChanges = {
    mode: "inline",
    since: 0,
    from: null,
    latest: 1,
    created: null,
    total: 3,
    units: [
      { index: 0, kind: "added", was: null, authors: [{ name: "Jessie", agent: false }], edits: 1, churn: false },
      { index: 1, kind: "changed", was: "a", authors: [{ name: "Jessie's Claude", agent: true }], edits: 1, churn: false },
    ],
    removed: [{ before: 2, texts: ["x"], authors: [{ name: "Jessie", agent: false }], at: "" }],
  };

  it("drops what only the reader typed and keeps their agents' changes", () => {
    const c = changesFor(base, "Jessie");
    expect(c.units.map((u) => u.index)).toEqual([1]);
    expect(c.removed).toEqual([]);
    expect(c.mode).toBe("inline");
  });

  it("is nothing when only the reader changed it, and leaves new and no-reader alone", () => {
    expect(changesFor({ ...base, units: [base.units[0]] }, "Jessie").mode).toBe("none");
    expect(changesFor({ ...base, mode: "new" }, "Jessie").mode).toBe("new");
    expect(changesFor(base, null)).toBe(base);
    expect(changesFor({ ...base, mode: "rewrite" }, "Sam").mode).toBe("rewrite");
  });

  it("calls the reader's own last edit theirs, and leaves anyone else's named", () => {
    const person = { ...base, from: { kind: "person" as const, name: "Jessie" } };
    expect(changesFor(person, "Jessie").from).toEqual({ kind: "mine" });
    expect(changesFor(person, "Sam").from).toEqual({ kind: "person", name: "Jessie" });
    expect(changesFor({ ...base, from: { kind: "visit" } }, "Jessie").from).toEqual({ kind: "visit" });
    expect(changesFor({ ...base, from: { kind: "check", name: "Jessie" } }, "Jessie").from).toEqual({ kind: "check", name: "you" });
    expect(changesFor({ ...base, from: { kind: "check", name: "Sam" } }, "Jessie").from).toEqual({ kind: "check", name: "Sam" });
  });
});

describe("changeAuthors", () => {
  it("counts each author's units, most first, removals by line", () => {
    const sam = { name: "Sam", agent: false };
    const claude = { name: "Claude", agent: true };
    expect(
      changeAuthors({
        units: [
          { index: 0, kind: "added", was: null, authors: [claude], edits: 1, churn: false },
          { index: 1, kind: "changed", was: "a", authors: [sam, claude], edits: 1, churn: false },
        ],
        removed: [{ before: 2, texts: ["x", "y"], authors: [sam], at: "" }],
      }),
    ).toEqual([
      { actor: sam, count: 3 },
      { actor: claude, count: 2 },
    ]);
    expect(changeAuthors({ units: [{ index: 0, kind: "added", was: null, authors: [{ name: "B", agent: false }, { name: "A", agent: false }], edits: 1, churn: false }], removed: [] }).map((a) => a.actor.name)).toEqual(["A", "B"]);
  });
});
