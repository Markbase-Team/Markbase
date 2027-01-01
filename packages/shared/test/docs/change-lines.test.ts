import { describe, expect, it } from "vitest";
import { changeLines, withConflicts } from "../../src/docs/change-lines";
import { createDoc, getMarkdown, setMarkdown } from "../../src/docs/crdt";
import type { DocConflict } from "../../src/docs/dream";
import { checkpoint } from "../../src/docs/versions";
import { ensureReview } from "../../src/docs/revisions";

// The lines of the change card: what an agent changed and nobody accepted,
// with the old and new words in order.

const CLAUDE = { author: "Jessie", agents: ["claude"] };

function edited(before: string, ...steps: { text: string; by: { author?: string; agents?: string[] } }[]) {
  const doc = createDoc(before);
  checkpoint(doc, { author: "Jessie" });
  ensureReview(doc);
  for (const { text, by } of steps) {
    setMarkdown(doc, text);
    checkpoint(doc, by);
  }
  return doc;
}
const linesOf = (before: string, after: string) => changeLines(edited(before, { text: after, by: CLAUDE }), "Jessie", "Jessie's Claude").lines;
/** A line as text: [-gone-]{+new+}. */
const drawn = (parts: { value: string; added?: boolean; removed?: boolean }[]) => parts.map((p) => (p.added ? `{+${p.value}+}` : p.removed ? `[-${p.value}-]` : p.value)).join("");

describe("changeLines", () => {
  it("marks the words that changed inside the line, and reads markdown as the page does", () => {
    const [line] = linesOf("# Plan\n\nThe **beta** opens on January 12 for everyone.\n", "# Plan\n\nThe **beta** opens on January 19 for everyone.\n");
    expect(line).toMatchObject({ id: "u1", kind: "changed", removed: null, by: [{ name: "Claude", agent: true }] });
    expect(drawn(line.parts)).toBe("The beta opens on January [-12 -]{+19 +}for everyone.");
  });

  it("marks the words of a line mostly rewritten like any other line's", () => {
    const [line] = linesOf("We ship the beta on Monday with all partners.\n", "We ship nothing at all until the beta partners sign off.\n");
    expect(drawn(line.parts)).toBe("We ship {+nothing at all until +}the beta [-on Monday with all partners.-]{+partners sign off.+}");
  });

  it("gives an added line whole, and removed ones one by one", () => {
    const lines = linesOf("# Plan\n\n- One\n- Two\n- Three\n\nEnd.\n", "# Plan\n\nEnd.\n\nSign the app first.\n");
    expect(lines.map((l) => [l.kind, l.removed ?? drawn(l.parts)])).toEqual([
      ["removed", ["One", "Two", "Three"]],
      ["added", "{+Sign the app first.+}"],
    ]);
  });

  it("says a line has only new formatting, and names a picture by its markdown", () => {
    expect(linesOf("Ship it.\n", "Ship **it**.\n")).toMatchObject([{ kind: "format", parts: [{ value: "Ship it." }] }]);
    expect(drawn(linesOf("Hi.\n", "Hi.\n\n![Chart](assets/chart.png)\n")[0].parts)).toContain("![Chart](assets/chart.png)");
  });

  it("cuts what goes on unchanged far from the change", () => {
    const far = Array.from({ length: 80 }, (_, i) => `w${i}`).join(" ");
    const [line] = linesOf(`${far} old ${far}\n`, `${far} new ${far}\n`);
    const text = drawn(line.parts);
    expect(text).toMatch(/^… w68 .* w79 \[-old -\]\{\+new \+\}w0 .* w11 …/);
    expect(text).not.toContain("w40");
  });

  it("shows the agent's own changes, also one a person touched after it, and counts the rest", () => {
    const doc = edited(
      "One is here.\n\nTwo is here.\n\nThree is here.\n",
      { text: "One was here.\n\nTwo is here.\n\nThree was here.\n", by: CLAUDE },
      { text: "One was here today.\n\nTwo was here.\n\nThree was here.\n", by: { author: "Sam" } },
    );
    const mine = changeLines(doc, "Jessie", "Jessie's Claude");
    expect(mine.lines.map((l) => [l.id, l.by.map((a) => a.name)])).toEqual([["u0", ["Claude", "Sam"]], ["u2", ["Claude"]]]);
    expect(mine.others).toBe(1);
    expect(changeLines(doc, "Jessie", null)).toMatchObject({ others: 0, lines: [{}, {}, {}] });
  });
});

describe("withConflicts", () => {
  const conflict = (quote: string): DocConflict => ({ id: "f1", quote, reason: "12 or 19.", other: { id: "d2", title: "Press kit", quote: "opens **January 12**" }, newer: null, choices: ["both"] });

  it("puts a conflict on the line that says its passage, read as the page reads", () => {
    const doc = edited("The beta opens January 12.\n\nFree.\n", { text: "The beta opens **January 19**.\n\nFree for now.\n", by: CLAUDE });
    const { lines } = changeLines(doc, "Jessie", null);
    const marked = withConflicts(lines, [conflict("opens **January 19**"), conflict("nowhere")], getMarkdown(doc));
    expect(marked.map((l) => l.conflicts.length)).toEqual([1, 0]);
    expect(marked[0].conflicts[0]).toMatchObject({ quote: "opens January 19", other: { quote: "opens January 12" } });
  });
});
