import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { createDoc, getMarkdown, setMarkdown } from "../../src/docs/crdt";
import { applyAcceptedEdit, acceptedMarkdown, acceptRevisions, rejectRevisions, revisionsOf, setTracking } from "../../src/docs/revisions";
import { noteTypist, recordEdits, unrecordedEdits } from "../../src/docs/typists";
import { VersionTracker } from "../../src/docs/version-tracker";
import { checkpoint, listVersions } from "../../src/docs/versions";

const LIST = "Plan.\n\n- one\n- two\n";
const CLAUDE = { author: "Jessie", agents: ["claude"] };

function docWith(text = LIST): Y.Doc {
  const doc = createDoc(text);
  checkpoint(doc, { author: "Jessie" });
  return doc;
}

/** `change` made in a window of its own, by `name`, or by a file sync that names nobody. */
function writes(doc: Y.Doc, name: string | null, change: (text: string) => string): void {
  const window = new Y.Doc();
  Y.applyUpdate(window, Y.encodeStateAsUpdate(doc));
  if (name) noteTypist(window, name);
  setMarkdown(window, change(getMarkdown(window)));
  Y.applyUpdate(doc, Y.encodeStateAsUpdate(window));
}

const waiting = (doc: Y.Doc, viewer: string | null) => revisionsOf(doc, viewer).revisions.map((r) => [r.now ?? r.was, r.by.map((b) => b.name).join(", ")]);
const credits = (doc: Y.Doc) => listVersions(doc).slice(1).map((v) => v.author ?? null);

describe("text no version has recorded yet", () => {
  it("is each writer's own, recorded in one version each", () => {
    const doc = docWith();
    writes(doc, "Jessie", (t) => t.replace("- one", "- one, from Jessie"));
    writes(doc, "Sam", (t) => t + "- from Sam\n");
    writes(doc, null, (t) => t + "- from a file\n");
    expect(waiting(doc, "Jessie")).toEqual([["- from Sam", "Sam"], ["- from a file", "Someone"]]);
    expect(waiting(doc, "Sam")).toEqual([["- one, from Jessie", "Jessie"], ["- from a file", "Someone"]]);
    expect(recordEdits(doc, unrecordedEdits(doc))).toBe(true);
    expect(credits(doc)).toEqual(["Jessie", "Sam", null]);
    expect(waiting(doc, "Jessie")).toEqual([["- from Sam", "Sam"], ["- from a file", "Someone"]]);
    expect(recordEdits(doc, unrecordedEdits(doc))).toBe(false);
  });

  it("of two people in one block is both's, and waits for each", () => {
    const doc = docWith();
    writes(doc, "Jessie", (t) => t.replace("- two", "- two apples"));
    writes(doc, "Sam", (t) => t.replace("- two", "- just two"));
    expect(unrecordedEdits(doc).map((e) => e.author)).toEqual(["Jessie + Sam"]);
    expect(waiting(doc, "Jessie")).toHaveLength(1);
    expect(waiting(doc, "Sam")).toHaveLength(1);
  });

  it("is the typist's when they fix, split, join or delete old text", () => {
    const old = "First words stay here.\n\nSecond paragraph.\n\nThird.\n";
    const changes: ((t: string) => string)[] = [
      (t) => t.replace("words", "word"),
      (t) => t.replace("words stay", "words\n\nstay"),
      (t) => t.replace("here.\n\nSecond", "here. Second"),
      (t) => t.replace("Second paragraph.\n\n", ""),
      () => "",
    ];
    for (const change of changes) {
      const doc = docWith(old);
      writes(doc, "Jessie", change);
      expect(waiting(doc, "Jessie")).toEqual([]);
      expect(acceptedMarkdown(doc, "Jessie")).toBe(getMarkdown(doc));
      expect(waiting(doc, "Sam").length).toBeGreaterThan(0);
    }
  });

  it("is nobody's when no editor said who typed it", () => {
    const doc = docWith();
    writes(doc, null, (t) => t + "- three\n");
    expect(waiting(doc, "Jessie")).toEqual([["- three", "Someone"]]);
  });

  it("is not marked for anyone while tracking is off", () => {
    const doc = docWith();
    writes(doc, "Claude's line", (t) => t.replace("- one", "- one more"));
    recordEdits(doc, unrecordedEdits(doc));
    setTracking(doc, false);
    writes(doc, "Jessie", (t) => t + "- three\n");
    writes(doc, null, (t) => t + "- four\n");
    for (const viewer of ["Jessie", "Sam"]) expect(waiting(doc, viewer).map(([text]) => text)).toEqual(["- one more"]);
    recordEdits(doc, unrecordedEdits(doc));
    expect(waiting(doc, "Sam").map(([text]) => text)).toEqual(["- one more"]);
  });
});

describe("a person's own typing", () => {
  const claude = LIST.replace("- two", "- two, by Claude") + "- new from Claude\n";

  function withClaude(): Y.Doc {
    const doc = docWith();
    setMarkdown(doc, claude);
    checkpoint(doc, CLAUDE);
    return doc;
  }

  it("leaves the agent's lines beside it waiting, and Reject all keeps it", () => {
    const doc = withClaude();
    writes(doc, "Jessie", (t) => t.replace("- one", "- one, typed") + "- mine\n");
    expect(waiting(doc, "Jessie").map(([text]) => text)).toEqual(["- two, by Claude", "- new from Claude"]);
    rejectRevisions(doc, "all", "Jessie");
    expect(getMarkdown(doc)).toBe("Plan.\n\n- one, typed\n- two\n- mine\n");
  });

  it("in an agent's line does not accept the line", () => {
    const doc = withClaude();
    writes(doc, "Jessie", (t) => t.replace("two, by", "two, also by"));
    expect(waiting(doc, "Jessie")).toContainEqual(["- two, also by Claude", "Jessie's Claude, Jessie"]);
  });

  it("is what an agent's later change is compared with, and put back to", () => {
    const doc = docWith();
    writes(doc, "Jessie", (t) => t + "- a line I typed\n");
    recordEdits(doc, unrecordedEdits(doc));
    const typed = getMarkdown(doc);
    setMarkdown(doc, typed.replace("a line I typed", "a line I typed, reworded"));
    checkpoint(doc, CLAUDE);
    expect(revisionsOf(doc, "Jessie").revisions).toMatchObject([{ kind: "changed", was: "- a line I typed", by: [{ name: "Jessie's Claude" }] }]);
    rejectRevisions(doc, "all", "Jessie");
    expect(getMarkdown(doc)).toBe(typed);
    setMarkdown(doc, LIST);
    checkpoint(doc, CLAUDE);
    expect(revisionsOf(doc, "Jessie").revisions).toMatchObject([{ kind: "removed", was: "- a line I typed" }]);
  });

  it("goes on being theirs when they accept something in the middle of a word", () => {
    for (const accept of [["u2"], "all"] as const) {
      const doc = withClaude();
      writes(doc, "Jessie", (t) => t + "- hel\n");
      acceptRevisions(doc, accept, "Jessie");
      writes(doc, "Jessie", (t) => t.replace("- hel\n", "- hello there\n"));
      const left = accept === "all" ? [] : ["- new from Claude"];
      expect(waiting(doc, "Jessie").map(([text]) => text)).toEqual(left);
      recordEdits(doc, unrecordedEdits(doc));
      expect(waiting(doc, "Jessie").map(([text]) => text)).toEqual(left);
    }
  });

  it("is accepted for everyone once a teammate accepts it, and only it", () => {
    const doc = withClaude();
    writes(doc, "Jessie", (t) => t + "- mine\n");
    const mine = revisionsOf(doc, "Sam").revisions.find((r) => r.now === "- mine")!;
    acceptRevisions(doc, [mine.id], "Sam");
    for (const viewer of ["Sam", "Jessie"]) expect(waiting(doc, viewer).map(([text]) => text)).toEqual(["- two, by Claude", "- new from Claude"]);
    expect(() => acceptRevisions(doc, [mine.id], "Jessie")).toThrow(/No revision/);
  });

  it("from before each person had an accepted text of their own is not marked for them", () => {
    const doc = docWith();
    setMarkdown(doc, LIST + "- old\n");
    checkpoint(doc, { author: "Jessie" });
    for (const key of [...doc.getMap("review").keys()]) if (key.startsWith("typist:")) doc.getMap("review").delete(key);
    expect(waiting(doc, "Jessie")).toEqual([]);
    expect(waiting(doc, "Sam")).toEqual([["- old", "Jessie"]]);
  });

  it("does not cover a file edited on their computer", () => {
    const doc = docWith();
    setMarkdown(doc, LIST + "- from disk\n");
    checkpoint(doc, { author: "Jessie", onDisk: true });
    expect(waiting(doc, "Jessie")).toEqual([["- from disk", "Jessie (file)"]]);
  });

  it("stays as it is when someone settles a conflict", () => {
    const doc = docWith();
    writes(doc, "Jessie", (t) => t + "- mine\n");
    applyAcceptedEdit(doc, { quote: "one", insert: "won" });
    checkpoint(doc, { author: "Sam" });
    expect(waiting(doc, "Jessie")).toEqual([]);
    expect(waiting(doc, "Ana")).toEqual([["- mine", "Jessie"]]);
  });
});

describe("a teammate typing at the end while their editor tidies the top", () => {
  it("leaves what is in between its writer's", () => {
    const doc = docWith("Notes.\n");
    writes(doc, "Jessie", (t) => `\n1. first\n2. second\n\n${t}`);
    writes(doc, "Sam", (t) => t.slice(1) + "\nfrom Sam\n");
    expect(waiting(doc, "Jessie")).toEqual([["from Sam", "Sam"]]);
    expect(waiting(doc, "Sam")).toEqual([["1. first", "Jessie"], ["2. second", "Jessie"]]);
  });

  it("is the only writer of a paragraph that follows a list", () => {
    const doc = docWith("Notes.\n");
    writes(doc, "Jessie", (t) => `${t}\n- first\n- second`);
    writes(doc, "Sam", (t) => t + "\n\nfrom Sam");
    expect(waiting(doc, "Jessie")).toEqual([["from Sam", "Sam"]]);
  });
});

describe("the version tracker of an editor", () => {
  it("records a teammate's typing under the teammate's name, and an unknown writer's under nobody's", () => {
    const doc = docWith();
    const tracker = new VersionTracker(doc, "editor", () => "Jessie");
    writes(doc, "Sam", (t) => t + "- from Sam\n");
    writes(doc, null, (t) => t.replace("- one", "- one from disk"));
    setMarkdown(doc, getMarkdown(doc) + "- from Jessie\n", "editor");
    const later = Date.now() + 60 * 60_000;
    expect(tracker.due(later)).toBe(true);
    expect(tracker.record({ author: "Jessie" }, later)).toBe(true);
    expect(credits(doc).sort()).toEqual(["Jessie", "Sam", null].sort());
    expect(waiting(doc, "Jessie").map(([, by]) => by)).toEqual(["Someone", "Sam"]);
    tracker.stop();
  });

  it("has nothing left to record once someone else recorded it", () => {
    const doc = docWith();
    const tracker = new VersionTracker(doc, "editor", () => "Jessie");
    setMarkdown(doc, LIST + "- three\n", "editor");
    recordEdits(doc, unrecordedEdits(doc));
    const later = Date.now() + 60 * 60_000;
    expect(tracker.record({ author: "Jessie" }, later)).toBe(false);
    expect(tracker.due(later)).toBe(false);
    tracker.stop();
  });

  /** Jessie's editor and the server's copy, which has what she typed up to `saved`. */
  function typingWhileSaved(saved: string, since: string) {
    const editor = docWith();
    const tracker = new VersionTracker(editor, "editor", () => "Jessie");
    setMarkdown(editor, saved, "editor");
    const server = new Y.Doc();
    Y.applyUpdate(server, Y.encodeStateAsUpdate(editor));
    setMarkdown(editor, since, "editor");
    return { editor, server, tracker };
  }
  const agentEdits = (server: Y.Doc) => {
    recordEdits(server, unrecordedEdits(server));
    setMarkdown(server, getMarkdown(server).replace("- one", "- one, by Claude"));
    checkpoint(server, CLAUDE);
  };

  it("keeps the typist's name on what they typed after the text an agent's edit was made on", () => {
    // The end of a word, a new line, and a line taken out again.
    const cases = [
      [LIST + "- a line sav\n", LIST + "- a line saved\n"],
      [LIST + "- mine\n", LIST + "- mine\n- mine too\n"],
      [LIST + "- mine\n", LIST],
    ];
    for (const [saved, since] of cases) {
      const { editor, server, tracker } = typingWhileSaved(saved, since);
      agentEdits(server);
      Y.applyUpdate(editor, Y.encodeStateAsUpdate(server), "remote");
      expect(waiting(editor, "Jessie")).toEqual([["- one, by Claude", "Jessie's Claude"]]);
      expect(new Set(waiting(editor, "Sam").map(([, by]) => by))).not.toContain("Someone");
      // And so for anyone who hears of it, and in the version that comes next.
      Y.applyUpdate(server, Y.encodeStateAsUpdate(editor));
      expect(waiting(server, "Sam")).toEqual(waiting(editor, "Sam"));
      recordEdits(server, unrecordedEdits(server));
      expect(credits(server)).not.toContain(null);
      tracker.stop();
    }
  });

  it("lets the name go when the version has all they typed", () => {
    const { editor, server, tracker } = typingWhileSaved(LIST + "- mine\n", LIST + "- mine\n");
    agentEdits(server);
    Y.applyUpdate(editor, Y.encodeStateAsUpdate(server), "remote");
    expect(editor.getMap("typists").size).toBe(0);
    tracker.stop();
  });

  /** Two people with a window each, both with typing no version holds; `change` is Jessie's. */
  function besideSam(text: string, change: (t: string) => string): Y.Doc {
    const doc = docWith(text);
    const at = (name: string) => {
      const window = new Y.Doc();
      Y.applyUpdate(window, Y.encodeStateAsUpdate(doc));
      return { window, tracker: new VersionTracker(window, "editor", () => name) };
    };
    const [jessie, sam] = [at("Jessie"), at("Sam")];
    setMarkdown(jessie.window, change(text), "editor");
    setMarkdown(sam.window, text + "\nFrom Sam.\n", "editor");
    for (const { window, tracker } of [jessie, sam]) {
      Y.applyUpdate(doc, Y.encodeStateAsUpdate(window));
      tracker.stop();
    }
    return doc;
  }
  const PROSE = "First words stay here.\n\nSecond paragraph has a few words.\n\nThird.\n\nLast.\n";

  it("credits who shortened, split, joined or deleted a line while someone else types", () => {
    const changes: ((t: string) => string)[] = [
      (t) => t.replace(" stay here", ""),
      (t) => t.replace("First words", "words"),
      (t) => t.replace("has a", "has\n\na"),
      (t) => t.replace("paragraph", "para\n\ngraph"),
      (t) => t.replace("few words", "fewwords"),
      (t) => t.replace("Second", "Sec ond"),
      (t) => t.replace("here.\n\nSecond", "here. Second"),
      (t) => t.replace("Third.\n\n", ""),
      (t) => t.replace("First words stay here.\n\n", ""),
    ];
    for (const change of changes) {
      const doc = besideSam(PROSE, change);
      for (const recorded of [false, true]) {
        if (recorded) recordEdits(doc, unrecordedEdits(doc));
        expect(waiting(doc, "Jessie")).toEqual([["From Sam.", "Sam"]]);
        const forSam = waiting(doc, "Sam").map(([, by]) => by);
        expect(forSam.length).toBeGreaterThan(0);
        expect(new Set(forSam)).toEqual(new Set(["Jessie"]));
      }
      expect(doc.getMap("cuts").size).toBe(0);
    }
  });

  it("says both when both took words out of one line, and nobody when no editor did", () => {
    const doc = besideSam(PROSE, (t) => t.replace("Second ", ""));
    writes(doc, null, (t) => t.replace(" stay here", ""));
    expect(waiting(doc, "Jessie")).toEqual([["First words.", "Someone"], ["From Sam.", "Sam"]]);
    const sam = new Y.Doc();
    Y.applyUpdate(sam, Y.encodeStateAsUpdate(doc));
    const tracker = new VersionTracker(sam, "editor", () => "Sam");
    setMarkdown(sam, getMarkdown(sam).replace(" few", ""), "editor");
    expect(waiting(sam, "Ana")).toContainEqual(["paragraph has a words.", "Jessie + Sam"]);
    tracker.stop();
  });

  it("keeps where they took words out when an agent's edit records the rest", () => {
    const doc = besideSam(PROSE, (t) => t);
    const editor = new Y.Doc();
    Y.applyUpdate(editor, Y.encodeStateAsUpdate(doc));
    const tracker = new VersionTracker(editor, "editor", () => "Jessie");
    setMarkdown(editor, getMarkdown(editor).replace(" stay here", ""), "editor");
    recordEdits(doc, unrecordedEdits(doc));
    // The server hears where, though not yet what: it clears the note with the rest.
    doc.getMap("cuts").clear();
    Y.applyUpdate(editor, Y.encodeStateAsUpdate(doc), "remote");
    expect(waiting(editor, "Sam")).toContainEqual(["First words.", "Jessie"]);
    tracker.stop();
  });

  it("is not whoever's editor tidies the space left behind", () => {
    const doc = besideSam(PROSE, (t) => t.replace("stay here.", ""));
    const sam = new Y.Doc();
    Y.applyUpdate(sam, Y.encodeStateAsUpdate(doc));
    const tracker = new VersionTracker(sam, "editor", () => "Sam");
    setMarkdown(sam, getMarkdown(sam).replace("words \n", "words\n").replace("Third.", "Thi."), "editor");
    expect(waiting(sam, "Jessie")).toEqual([["Thi.", "Sam"], ["Third.", "Sam"], ["From Sam.", "Sam"]]);
    tracker.stop();
  });

  it("notes a line once however many keys it takes", () => {
    const doc = docWith(PROSE);
    const tracker = new VersionTracker(doc, "editor", () => "Jessie");
    for (let i = 0; i < 10; i++) setMarkdown(doc, getMarkdown(doc).replace(/.\n\nSecond/, "\n\nSecond"), "editor");
    expect(doc.getMap("cuts").size).toBe(1);
    tracker.stop();
  });
});
