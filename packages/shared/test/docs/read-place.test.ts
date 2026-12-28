import { describe, expect, it } from "vitest";
import { applyAnchoredEdit, checkpoint, createDoc, getMarkdown, recordEdits, setMarkdown, type VersionCredit } from "../../src/docs";
import { noteTypist } from "../../src/docs/typists";
import { followPassage, PassageChangedError } from "../../src/docs/read-place";

// Two agents and one line: the words an agent quotes are the ones it read,
// not the same words in a sentence further down.

const TEXT = "# Plan\n\nThe review is on Monday at ten.\n\nLunch is on Monday too.\n";
const CLAUDE: VersionCredit = { author: "Jessie", agents: ["claude"] };
const CODEX: VersionCredit = { author: "Jessie", agents: ["codex"] };
const ME = "Jessie's Claude";

/** A document written at time 0, and each later text a version a second apart. */
function history(...later: [VersionCredit, (text: string) => string][]) {
  const doc = createDoc(TEXT);
  recordEdits(doc, [{ author: "Jessie", text: TEXT }], { at: 0 });
  for (const [by, change] of later) {
    setMarkdown(doc, change(getMarkdown(doc)));
    checkpoint(doc, by);
  }
  return doc;
}
const swap = (a: string, b: string) => (text: string) => text.replace(a, b);
/** Edit as one who read the document before anything but its first version. */
function edit(doc: ReturnType<typeof createDoc>, quote: string, insert: string, by: string | null = ME) {
  applyAnchoredEdit(doc, { quote, insert, read: { at: 0, by } });
  return getMarkdown(doc);
}

describe("an edit made on what its writer read", () => {
  it("is refused when someone changed those words, though they stand elsewhere, and says who", () => {
    const doc = history([CODEX, swap("Monday", "Tuesday")]);
    const before = getMarkdown(doc);
    expect(() => edit(doc, "Monday", "Friday")).toThrow(/^Anchor not found: "Monday".*Jessie's Codex changed that line.*docs_readDoc/);
    expect(getMarkdown(doc)).toBe(before);
  });

  it("goes in when other words of the line changed", () => {
    expect(edit(history([CODEX, swap("at ten", "at noon")]), "Monday", "Friday")).toContain("The review is on Friday at noon.\n\nLunch is on Monday");
  });

  it("goes where the words were read when the same words were since added above", () => {
    const doc = history([CODEX, swap("The review", "Doors open Monday.\n\nThe review")]);
    expect(edit(doc, "Monday", "Friday")).toContain("Doors open Monday.\n\nThe review is on Friday at ten.");
  });

  it("goes in when its writer has read the change", () => {
    const doc = history([CODEX, swap("Monday", "Tuesday")]);
    applyAnchoredEdit(doc, { quote: "Monday", insert: "Friday", read: { at: Date.now() + 1000, by: ME } });
    expect(getMarkdown(doc)).toContain("Tuesday at ten.\n\nLunch is on Friday");
  });

  it("follows the writer's own edits: each Monday in turn", () => {
    expect(edit(history([CLAUDE, swap("Monday", "Friday")]), "Monday", "Friday")).toContain("Lunch is on Friday too.");
  });

  it("quotes words someone added since", () => {
    expect(edit(history([CODEX, swap("Monday", "Tuesday")]), "Tuesday", "Friday")).toContain("The review is on Friday at ten.");
  });

  it("counts typing no version has yet, by its typist", () => {
    const doc = history();
    noteTypist(doc, "Ben");
    setMarkdown(doc, swap("Monday", "Tuesday")(getMarkdown(doc)));
    expect(() => edit(doc, "Monday", "Friday")).toThrow(/Ben changed that line/);
  });

  it("follows the words past many versions and more than one keyframe", () => {
    const more = Array.from({ length: 45 }, (_, i): [VersionCredit, (t: string) => string] => [CODEX, (t) => `Line ${i} Monday\n\n${t}`]);
    expect(edit(history(...more), "Monday", "Friday")).toContain("The review is on Friday at ten.");
    expect(() => edit(history(...more, [{ author: "Ben" }, swap("review is on Monday", "review is off")]), "Monday", "Friday")).toThrow(/Ben changed/);
  });

  it("without a read, takes the first place, as before", () => {
    const doc = history([CODEX, swap("Monday", "Tuesday")]);
    applyAnchoredEdit(doc, { quote: "Monday", insert: "Friday" });
    expect(getMarkdown(doc)).toContain("Lunch is on Friday");
  });

  it("still says a quote was never there", () => {
    const doc = history([CODEX, swap("Monday", "Tuesday")]);
    expect(() => edit(doc, "Sunday", "x")).toThrow('Anchor not found: "Sunday"');
    expect(() => edit(doc, "Sunday", "x")).not.toThrow(PassageChangedError);
  });
});

describe("followPassage", () => {
  const at = (before: string, after: string, quote: string) => followPassage(before, after, before.indexOf(quote), quote.length);

  it("follows a passage of several lines whose first line changed before it", () => {
    const after = "one new two\nthree\nfour\n";
    expect(at("one two\nthree\nfour\n", after, "two\nthree")).toBe(after.indexOf("two\nthree"));
  });

  it("is lost when a word is put in the middle of it, or it is deleted", () => {
    expect(at("a b c\n", "a x b c\n", "a b")).toBeNull();
    expect(at("a\nb\nc\n", "a\nc\n", "b")).toBeNull();
  });
});
