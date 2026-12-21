import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  acceptRevisions,
  appendVersion,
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
  wholeHistory,
  type ArchivedVersion,
} from "../src/docs";
import { pinnedText, pinText } from "../src/docs";
import { setArchivedCount } from "../src/docs/versions";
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

describe("archiveOldVersions", () => {
  it("leaves a document alone until it holds more than ARCHIVE_AT", () => {
    const doc = docWith(100);
    expect(archiveOldVersions(doc)).toEqual([]);
    expect(archivedCount(doc)).toBe(0);
  });

  it("moves the oldest out at a keyframe, keeps the newest, and every index stays where it was", () => {
    const doc = docWith(130);
    acceptRevisions(doc, "all");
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

  it("is the same document to every reader that reads the archive too", () => {
    const doc = docWith(250);
    acceptRevisions(doc, "all");
    const all = versionContents(doc);
    const credit = lineCredit(doc);
    const archived = archiveOldVersions(doc);
    const kept = restore(snapshot(doc));

    const history = wholeHistory(archived, kept);
    expect(history.map((v) => v.content)).toEqual(all);
    expect(history.map((v) => v.index)).toEqual(all.map((_, i) => i));
    expect(versionText(archived, kept, 3)).toBe(all[3]);
    expect(versionText(archived, kept, 249)).toBe(all[249]);
    expect(lineCredit(kept, history)).toEqual(credit);
    expect(docAnalytics(kept, [], history).credit?.lines).toBe(credit.lines);
  });

  it("shrinks what the CRDT carries", () => {
    const doc = docWith(400);
    acceptRevisions(doc, "all");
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
    acceptRevisions(doc, "all");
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
    acceptRevisions(doc, "all");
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
    acceptRevisions(doc, "all");
    expect(archiveOldVersions(doc, { keep: 125, at: 100 })).toEqual([]);
  });

  it("writes a pinned version's text into the pin before it goes", () => {
    const doc = docWith(130);
    acceptRevisions(doc, "all");
    pinVersion(doc, 5);
    expect(pinnedText(doc)).toBeNull();
    archiveOldVersions(doc);
    expect(pinnedVersion(doc)).toBe(5);
    expect(pinnedText(doc)).toBe(textAt(5));
    expect(publishedMarkdown(doc)).toBe(textAt(5));
  });

  it("leaves a pin alone when it already has its text or is not archived", () => {
    const doc = docWith(130);
    acceptRevisions(doc, "all");
    pinText(doc, 5, "chosen text");
    archiveOldVersions(doc);
    expect(pinnedText(doc)).toBe("chosen text");

    const recent = docWith(130);
    acceptRevisions(recent, "all");
    pinVersion(recent, 120);
    archiveOldVersions(recent);
    expect(pinnedText(recent)).toBeNull();
    expect(publishedMarkdown(recent)).toBe(textAt(120));
  });
});

describe("reading the archive", () => {
  function archivedDoc(): { doc: Y.Doc; archived: ArchivedVersion[]; all: string[] } {
    const doc = docWith(130);
    acceptRevisions(doc, "all");
    const all = versionContents(doc);
    return { doc, archived: archiveOldVersions(doc), all };
  }

  it("refuses an archive read that came back short or out of order", () => {
    const { doc, archived } = archivedDoc();
    expect(() => wholeHistory(archived.slice(1), doc)).toThrow("holds 79 of this document's 80");
    const gap = [...archived.slice(0, 10), { ...archived[10], index: 11 }, ...archived.slice(11)];
    expect(() => wholeHistory(gap, doc)).toThrow("archived versions");
  });

  it("orders the archive and ignores rows past what the CRDT says is archived", () => {
    const { doc, archived, all } = archivedDoc();
    const extra = { index: 80, entry: archived[0].entry };
    const history = wholeHistory([extra, ...archived].reverse(), doc);
    expect(history.map((v) => v.content)).toEqual(all);
  });

  it("reads one archived version from the archive up to it", () => {
    const { doc, archived, all } = archivedDoc();
    expect(versionText(archived.slice(0, 11), doc, 10)).toBe(all[10]);
    expect(() => versionText([], doc, 10)).toThrow(ArchivedVersionError);
    expect(() => versionText(archived.slice(2), doc, 10)).toThrow(ArchivedVersionError);
    expect(() => versionText(archived, doc, -1)).toThrow("No version -1");
  });

  it("takes a document with nothing archived as a whole history of its own", () => {
    const doc = docWith(3);
    expect(wholeHistory([], doc).map((v) => v.content)).toEqual(versionContents(doc));
  });

  it("refuses a patch that no longer applies", () => {
    const { doc, archived } = archivedDoc();
    const broken = archived.map((a) => (a.index === 3 ? { ...a, entry: { ...a.entry, patch: "@@ -1,1 +1,1 @@\n-nothing like this\n+x\n" } } : a));
    expect(() => wholeHistory(broken, doc)).toThrow("Version 3 could not be reconstructed");
  });
});

describe("versionContent", () => {
  it("says when a patch the document holds no longer applies", () => {
    const doc = docWith(3);
    doc.getArray("versions").push([{ at: 1, added: 0, removed: 0, patch: "@@ -1,1 +1,1 @@\n-nothing like this\n+x\n" }]);
    expect(() => versionContent(doc, 3)).toThrow("Version 3 could not be reconstructed");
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
    acceptRevisions(doc, "all");
    archiveOldVersions(doc);
    const tracker = new VersionTracker(doc, "me");
    expect(tracker.lastVersionContent).toBe(textAt(129));
    expect(tracker.lastVersionAt).toBe(listVersions(doc).at(-1)!.at);
    tracker.stop();
  });
});
