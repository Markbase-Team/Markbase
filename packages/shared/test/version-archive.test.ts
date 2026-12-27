import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  acceptRevisions,
  appendVersion,
  ownHistory,
  setMarkdown,
  archiveOldVersions,
  archivedCount,
  ArchivedVersionError,
  createDoc,
  docAnalytics,
  lineCredit,
  listVersions,
  pinVersion,
  pinnedVersion,
  publishedMarkdown,
  readReview,
  restore,
  snapshot,
  versionContent,
  versionContents,
  versionCount,
  versionText,
  archiveRanges,
  changesThrough,
  eventsOfVersions,
  historyTotals,
  firstVersionOf,
  lastMeaningfulChange,
  lastMeaningfulChangeOf,
  mergeRanges,
  stepsBetween,
  timelineVersion,
  timelineWindow,
  versionsSince,
  TIMELINE_VERSIONS,
  type ArchivedVersion,
  type TimelineVersion,
} from "../src/docs";
import { carry, ownersOf, runsOf, setHistoryTotals, walkTotals, type LineWriter } from "../src/docs/history-totals";
import { versionChangeCount } from "../src/docs/doc-events";
import { pinnedText, pinText } from "../src/docs";
import { keyframeOf, setArchivedCount } from "../src/docs/versions";
import { VersionTracker } from "../src/docs/version-tracker";

/** The text of version `v`: thirty paragraphs, one of them changed per version, long enough to store as a patch. */
function textAt(v: number): string {
  const lines = Array.from({ length: 30 }, (_, p) => `Paragraph ${p} reads as it did at version ${p === v % 30 ? v : 0}.`);
  return lines.join("\n\n") + "\n";
}

/** A document with `n` versions, every one by Ada. */
function docWith(n: number): Y.Doc {
  const doc = createDoc();
  for (let v = 0; v < n; v++) appendVersion(doc, textAt(v), { author: "Ada" });
  return doc;
}

/** Accept everything, with the document saying what its last version does. */
function acceptAll(doc: Y.Doc): void {
  setMarkdown(doc, ownHistory(doc).at(-1)!.content);
  acceptRevisions(doc, "all", null);
}

/**
 * A document with `n` versions by three writers, some of them only
 * cosmetic, some setting a property: what line credit, status and the
 * timeline's counts tell apart.
 */
function mixedDoc(n: number): Y.Doc {
  const doc = createDoc();
  for (let v = 0; v < n; v++) {
    const who = v % 3 === 0 ? { author: "Ada" } : v % 3 === 1 ? { author: "Ada", agents: ["claude"] } : { author: "Bo" };
    // Every seventh version only re-spaces the one before: not a meaningful change.
    const body = v % 7 === 6 ? textAt(v - 1).replace("Paragraph 1 ", "Paragraph  1 ") : textAt(v);
    const props = v % 11 === 10 ? `---\nstatus: draft${v}\n---\n\n` : "";
    appendVersion(doc, props + body, who);
  }
  acceptAll(doc);
  return doc;
}

/** The versions of `doc` as the timeline reads them, every one. */
function everyVersion(doc: Y.Doc): TimelineVersion[] {
  const contents = versionContents(doc);
  return listVersions(doc).map((v, i) => ({ index: v.index, at: v.at, content: contents[i], author: v.author, agents: v.agents, mixed: v.mixed }));
}

describe("archiveOldVersions", () => {
  it("leaves a document alone until it holds more than ARCHIVE_AT", () => {
    const doc = docWith(100);
    expect(archiveOldVersions(doc)).toEqual([]);
    expect(archivedCount(doc)).toBe(0);
  });

  it("moves the oldest out at a keyframe, keeps the newest, and every index stays where it was", () => {
    const doc = docWith(130);
    acceptAll(doc);
    const before = versionContents(doc);

    const archived = archiveOldVersions(doc);

    // The newest 50 are kept, so the cut is at the keyframe at or before 80.
    expect(archived.map((a) => a.index)).toEqual(Array.from({ length: 80 }, (_, i) => i));
    expect(archivedCount(doc)).toBe(80);
    expect(versionCount(doc)).toBe(130);
    expect(listVersions(doc).map((v) => v.index)).toEqual(Array.from({ length: 50 }, (_, i) => 80 + i));
    expect(versionContent(doc, 80)).toBe(before[80]);
    expect(versionContent(doc, 129)).toBe(before[129]);
    expect(() => versionContent(doc, 79)).toThrow(ArchivedVersionError);
    expect(() => versionContent(doc, 130)).toThrow("No version 130");

    // The next version keeps the keyframe rhythm of the whole history.
    appendVersion(doc, textAt(130));
    appendVersion(doc, textAt(140));
    expect(versionCount(doc)).toBe(132);
    expect(versionContent(doc, 131)).toBe(textAt(140));
  });

  it("is the same document to every reader, with the totals the CRDT keeps", () => {
    const doc = mixedDoc(250);
    const all = versionContents(doc);
    const credit = lineCredit(doc);
    const changed = lastMeaningfulChangeOf(doc);
    const versions = everyVersion(doc);
    const first = listVersions(doc)[0];
    const archived = archiveOldVersions(doc);
    const kept = restore(snapshot(doc));

    expect(archivedCount(kept)).toBe(200);
    expect(versionText(archived, kept, 3)).toBe(all[3]);
    expect(versionText(archived, kept, 249)).toBe(all[249]);
    // Line credit and status read the CRDT alone, and say what the whole history says.
    expect(lineCredit(kept)).toEqual(credit);
    expect(docAnalytics(kept, []).credit?.lines).toBe(credit.lines);
    expect(lastMeaningfulChangeOf(kept)).toEqual(changed);
    expect(lastMeaningfulChangeOf(kept)).toEqual(lastMeaningfulChange(versions));
    // Each row counts the timeline's changes through it, as the timeline makes them.
    const events = eventsOfVersions(versions).filter((e) => e.kind !== "doc.created");
    for (const a of [archived[0], archived[57], archived[199]]) {
      expect(a.changes).toBe(events.filter((e) => (e.fields.version as number) <= a.index).length);
    }
    expect(changesThrough(kept, 249)).toBe(events.length);
    expect(changesThrough(kept, 199)).toBeNull();
    expect(historyTotals(kept)!.created).toEqual(first);
    expect(firstVersionOf(kept)).toEqual(first);
  });

  it("keeps the totals right across archives", () => {
    const doc = mixedDoc(260);
    const once = archiveOldVersions(doc);
    for (let v = 260; v < 420; v++) appendVersion(doc, textAt(v), { author: v % 2 ? "Bo" : "Cy" });
    acceptAll(doc);
    const credit = lineCredit(doc);
    const changed = lastMeaningfulChangeOf(doc);
    const counted = changesThrough(doc, once.length);
    const twice = archiveOldVersions(doc);
    expect(twice[0].index).toBe(once.length);
    expect(twice[0].changes).toBe(counted);
    expect(lineCredit(doc)).toEqual(credit);
    expect(lastMeaningfulChangeOf(doc)).toEqual(changed);
  });

  it("says nothing of a document with no versions", () => {
    const doc = createDoc("x");
    expect(historyTotals(doc)).toBeNull();
    expect(firstVersionOf(doc)).toBeNull();
    expect(lastMeaningfulChangeOf(doc)).toBeNull();
    expect(changesThrough(doc, 0)).toBe(0);
    expect(lineCredit(doc).lines).toBe(1);
  });

  it("starts from the first version held when the archive kept no totals", () => {
    const doc = mixedDoc(250);
    archiveOldVersions(doc);
    // Archived before totals were kept: as if the first version held made the document.
    setHistoryTotals(doc, { ...historyTotals(doc)!, at: 1 });
    const totals = historyTotals(doc)!;
    expect(totals.at).toBe(200);
    expect(totals.created.index).toBe(200);
    expect(totals.changes).toBe(0);
  });

  it("shrinks what the CRDT carries", () => {
    const doc = docWith(400);
    acceptAll(doc);
    const size = snapshot(doc).length;
    archiveOldVersions(doc);
    expect(snapshot(doc).length).toBeLessThan(size / 3);
  });

  it("keeps the versions track changes reads from, up to a cap", () => {
    const doc = docWith(150);
    // Nobody accepted: since is 0, so nothing goes while the CRDT holds 200 or fewer.
    expect(readReview(doc)?.since).toBe(0);
    expect(archiveOldVersions(doc)).toEqual([]);

    // Accepted at 120: the cut stops at the keyframe at or before it.
    acceptAll(doc);
    for (let v = 150; v < 160; v++) appendVersion(doc, textAt(v));
    const review = readReview(doc)!;
    expect(review.since).toBe(149);
    const kept = docWith(150);
    // Past the cap, versions go whatever was not accepted.
    for (let v = 150; v < 260; v++) appendVersion(kept, textAt(v));
    expect(archiveOldVersions(kept).length).toBe(200);
  });

  it("counts since in the whole history on a later archive too", () => {
    const doc = docWith(260);
    acceptAll(doc);
    expect(readReview(doc)!.since).toBe(259);
    archiveOldVersions(doc);
    expect(archivedCount(doc)).toBe(200);
    for (let v = 260; v < 400; v++) appendVersion(doc, textAt(v));
    // since 259 is the CRDT's 59th: the cut stops at the keyframe before it, 240.
    const next = archiveOldVersions(doc);
    expect([next[0].index, next.at(-1)!.index]).toEqual([200, 239]);
    expect(archivedCount(doc)).toBe(240);
  });

  it("archives nothing when no keyframe is in reach", () => {
    const doc = docWith(130);
    acceptAll(doc);
    expect(archiveOldVersions(doc, { keep: 125, at: 100 })).toEqual([]);
  });

  it("writes a pinned version's text into the pin before it goes", () => {
    const doc = docWith(130);
    acceptAll(doc);
    pinVersion(doc, 5);
    expect(pinnedText(doc)).toBeNull();
    archiveOldVersions(doc);
    expect(pinnedVersion(doc)).toBe(5);
    expect(pinnedText(doc)).toBe(textAt(5));
    expect(publishedMarkdown(doc)).toBe(textAt(5));
  });

  it("leaves a pin alone when it already has its text or is not archived", () => {
    const doc = docWith(130);
    acceptAll(doc);
    pinText(doc, 5, "chosen text");
    archiveOldVersions(doc);
    expect(pinnedText(doc)).toBe("chosen text");

    const recent = docWith(130);
    acceptAll(recent);
    pinVersion(recent, 120);
    archiveOldVersions(recent);
    expect(pinnedText(recent)).toBeNull();
    expect(publishedMarkdown(recent)).toBe(textAt(120));
  });
});

describe("reading the archive", () => {
  function archivedDoc(): { doc: Y.Doc; archived: ArchivedVersion[]; all: string[] } {
    const doc = docWith(130);
    acceptAll(doc);
    const all = versionContents(doc);
    return { doc, archived: archiveOldVersions(doc), all };
  }

  it("reads one archived version from its keyframe", () => {
    const { doc, archived, all } = archivedDoc();
    expect(keyframeOf(57)).toBe(40);
    expect(archiveRanges(doc, { texts: [57] })).toEqual([{ from: 40, below: 58 }]);
    expect(versionText(archived.slice(40, 58), doc, 57)).toBe(all[57]);
    expect(versionText(archived.slice(0, 11), doc, 10)).toBe(all[10]);
    expect(() => versionText([], doc, 10)).toThrow(ArchivedVersionError);
    expect(() => versionText(archived.slice(2), doc, 10)).toThrow(ArchivedVersionError);
    expect(() => versionText(archived, doc, -1)).toThrow("No version -1");
    expect(() => versionText(archived, doc, 130)).toThrow("No version 130");
    expect(versionText([], doc, 100)).toBe(all[100]);
  });

  it("refuses an archive read that came back short or out of order", () => {
    const { doc, archived } = archivedDoc();
    const gap = [...archived.slice(0, 10), { ...archived[10], index: 11 }, ...archived.slice(11)];
    expect(() => stepsBetween(gap, doc, 0, 20)).toThrow(ArchivedVersionError);
    expect(() => stepsBetween(archived.slice(1), doc, 0, 3)).toThrow(ArchivedVersionError);
    expect(() => stepsBetween(archived, doc, 5, 4)).toThrow("No versions 5 to 4");
  });

  it("orders the rows it is given and spans the archive and the CRDT", () => {
    const { doc, archived, all } = archivedDoc();
    const steps = stepsBetween([...archived].reverse(), doc, 75, 90);
    expect(steps.map((s) => s.meta.index)).toEqual(Array.from({ length: 16 }, (_, i) => 75 + i));
    expect(steps.map((s) => s.content)).toEqual(all.slice(75, 91));
    expect(stepsBetween([], doc, 85, 86).map((s) => s.content)).toEqual(all.slice(85, 87));
  });

  it("refuses a keyframe that is not stored whole", () => {
    const { doc, archived } = archivedDoc();
    const broken = archived.map((a) => (a.index === 0 ? { ...a, entry: { ...a.entry, full: undefined, patch: "" } } : a));
    expect(() => versionText(broken, doc, 3)).toThrow("Version 0 is not stored whole");
  });

  it("reads a patch that applies to nothing as no change", () => {
    const { doc, archived } = archivedDoc();
    const broken = archived.map((a) => (a.index === 3 ? { ...a, entry: { ...a.entry, patch: "@@ -1,1 +1,1 @@\n-nothing like this\n+x\n" } } : a));
    expect(versionText(broken, doc, 3)).toBe(versionText(broken, doc, 2));
  });

  it("names the rows a reader needs, merged, and none the CRDT holds", () => {
    const { doc } = archivedDoc();
    expect(archiveRanges(doc, {})).toEqual([]);
    expect(archiveRanges(doc, { texts: [100, -1] })).toEqual([]);
    expect(archiveRanges(doc, { from: null })).toEqual([]);
    expect(archiveRanges(doc, { from: 90 })).toEqual([]);
    expect(archiveRanges(doc, { texts: [5, 21], from: 65 })).toEqual([
      { from: 0, below: 6 },
      { from: 20, below: 22 },
      { from: 60, below: 80 },
    ]);
    expect(archiveRanges(doc, { from: -3, to: 30 })).toEqual([{ from: 0, below: 31 }]);
    expect(mergeRanges([{ from: 10, below: 20 }, { from: 0, below: 10 }, { from: 15, below: 18 }])).toEqual([{ from: 0, below: 20 }]);
  });

  it("walks changes since an old version with nobody named for what came before the window", () => {
    const doc = mixedDoc(250);
    const all = everyVersion(doc);
    const archived = archiveOldVersions(doc);
    const window = timelineWindow(250);
    expect(window).toBe(250 - TIMELINE_VERSIONS);

    const near = versionsSince(archived, doc, 120, window);
    expect(near.map((v) => v.index)).toEqual(all.slice(120).map((v) => v.index));
    expect(near).toEqual(all.slice(120));

    const far = versionsSince(archived, doc, 10, window);
    expect(far.map((v) => v.index)).toEqual([10, ...all.slice(window - 1).map((v) => v.index)]);
    expect(far[0]).toEqual(all[10]);
    expect(far[1]).toEqual({ index: window - 1, at: all[window - 1].at, content: all[window - 1].content });
    expect(far.slice(2)).toEqual(all.slice(window));
  });

  it("pages the timeline by TIMELINE_VERSIONS", () => {
    expect(timelineWindow(50)).toBe(0);
    expect(timelineWindow(450)).toBe(250);
    expect(timelineWindow(450, 250)).toBe(50);
    expect(timelineWindow(450, 900)).toBe(250);
    expect(timelineVersion({ meta: { index: 3, at: 9, author: "Ada", added: 1, removed: 0, label: "x" }, content: "c" })).toEqual({
      index: 3,
      at: 9,
      content: "c",
      author: "Ada",
      agents: undefined,
      mixed: undefined,
    });
  });
});

describe("line credit runs", () => {
  it("keeps owners as runs and back", () => {
    const ada: LineWriter = { kind: "person", agents: [], person: "Ada" };
    const bo: LineWriter = { kind: "person", agents: [], person: "Bo" };
    const runs = runsOf([ada, ada, bo, ada]);
    expect(runs).toEqual([{ lines: 2, writer: ada }, { lines: 1, writer: bo }, { lines: 1, writer: ada }]);
    expect(ownersOf(runs)).toEqual([ada, ada, bo, ada]);
  });

  it("names nobody for a kept line it has no owner for, and walks nowhere with no steps", () => {
    const ada: LineWriter = { kind: "person", agents: [], person: "Ada" };
    expect(carry([], "a\nb", "a\nb\nc", ada)).toEqual([{ kind: "unrecorded", agents: [], person: null }, { kind: "unrecorded", agents: [], person: null }, ada]);
    const totals = historyTotals(docWith(2))!;
    expect(walkTotals(totals, [])).toEqual({ totals, changes: [totals.changes], owners: ownersOf(totals.credit) });
  });

  it("counts a version's timeline changes as the timeline makes them", () => {
    expect(versionChangeCount("a", "a")).toBe(0);
    expect(versionChangeCount("a", "b")).toBe(1);
    expect(versionChangeCount("---\nx: 1\n---\n\na", "---\nx: 2\ny: 3\n---\n\n*a*")).toBe(2);
  });
});

describe("versionContent", () => {
  it("reads a patch the document holds that applies to nothing as no change", () => {
    const doc = docWith(3);
    doc.getArray("versions").push([{ at: 1, added: 0, removed: 0, patch: "@@ -1,1 +1,1 @@\n-nothing like this\n+x\n" }]);
    expect(versionContent(doc, 3)).toBe(versionContent(doc, 2));
    expect(versionContents(doc)[3]).toBe(versionContent(doc, 2));
  });

  it("reads past an entry with neither text nor a patch as no change", () => {
    const doc = docWith(3);
    doc.getArray("versions").push([{ at: 1, added: 0, removed: 0 }]);
    expect(versionContent(doc, 3)).toBe(textAt(2));
  });
});

describe("archivedCount", () => {
  it("reads only a whole positive number", () => {
    const doc = createDoc("x");
    expect(archivedCount(doc)).toBe(0);
    setArchivedCount(doc, 2.5);
    expect(archivedCount(doc)).toBe(0);
    setArchivedCount(doc, -1);
    expect(archivedCount(doc)).toBe(0);
    setArchivedCount(doc, 40);
    expect(archivedCount(doc)).toBe(40);
  });
});

describe("a document whose old versions were archived", () => {
  it("is followed by the version tracker from its newest version", () => {
    const doc = docWith(130);
    acceptAll(doc);
    archiveOldVersions(doc);
    const tracker = new VersionTracker(doc, "me");
    expect(tracker.lastVersionContent).toBe(textAt(129));
    expect(tracker.lastVersionAt).toBe(listVersions(doc).at(-1)!.at);
    tracker.stop();
  });
});

describe("two versions recorded at the same moment", () => {
  /** `texts(base)` recorded by two writers who both had `doc`, merged. Client ids fix the order: Ada's first. */
  function atOnce(doc: Y.Doc, ada: string, bob: string): Y.Doc {
    const [a, b] = [new Y.Doc(), new Y.Doc()];
    a.clientID = 1;
    b.clientID = 2;
    for (const d of [a, b]) Y.applyUpdate(d, snapshot(doc));
    appendVersion(a, ada, { author: "Ada" });
    appendVersion(b, bob, { author: "Bob" });
    const merged = new Y.Doc();
    Y.applyUpdate(merged, snapshot(a));
    Y.applyUpdate(merged, snapshot(b));
    return merged;
  }
  const changed = (v: number, words: string) => textAt(v).replace(/^Paragraph 9 .*$/m, words);

  it("reads each as its writer left it, and goes on from there", () => {
    const merged = atOnce(docWith(3), changed(2, "Ada's line."), changed(2, "Bob's line."));
    const texts = [textAt(0), textAt(1), textAt(2), changed(2, "Ada's line."), changed(2, "Bob's line.")];
    expect(versionContents(merged)).toEqual(texts);
    expect(texts.map((_, i) => versionContent(merged, i))).toEqual(texts);
    expect(appendVersion(merged, textAt(5), { author: "Ada" })).toBe(true);
    expect(versionContent(merged, 5)).toBe(textAt(5));
    expect(versionContent(merged, 4)).toBe(texts[4]);
  });

  it("reads the same when one of the two is stored whole", () => {
    // Both had 20 versions, so both record a keyframe; then both had 21, and Ada's is short enough to store whole.
    const merged = atOnce(docWith(21), "Short.\n", changed(20, "Bob's line."));
    expect(versionContent(merged, 21)).toBe("Short.\n");
    expect(versionContent(merged, 22)).toBe(changed(20, "Bob's line."));
    expect(versionContents(merged)[22]).toBe(versionContent(merged, 22));
  });

  it("keeps the version at a keyframe whole in the archive, whoever took its place", () => {
    // Both had 19 versions: Bob's lands at 20, a keyframe, as a patch.
    let doc = atOnce(docWith(19), changed(18, "Ada's line."), changed(18, "Bob's line."));
    for (let v = 21; v < 60; v++) appendVersion(doc, textAt(v), { author: "Ada" });
    const before = versionContents(doc);
    const archived = archiveOldVersions(doc, { keep: 5, at: 10, most: 10 });
    doc = restore(snapshot(doc));
    expect(archived.length).toBeGreaterThan(21);
    expect(archived[20].entry).toMatchObject({ author: "Bob", full: changed(18, "Bob's line.") });
    expect(archived[20].entry.patch).toBeUndefined();
    for (const i of [19, 20, 21, archived.length - 1]) expect(versionText(archived, doc, i)).toBe(before[i]);
  });
});
