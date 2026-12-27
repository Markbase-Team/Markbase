// Archiving a document's older versions out of its CRDT.
//
// Every version lives in the CRDT ("versions", versions.ts), so it travels to
// every reader and writer: a document edited a thousand times carried 3.5 MB
// of history to change one word, and every save, sync and accept paid for it.
// Most of that history is only read when someone opens the timeline.
//
// So the server, when it saves, moves the oldest versions to its archive
// (docs.doc_versions) and the CRDT keeps the recent ones:
//
//   Y.Doc
//   ├── "versions" : Y.Array   versions archivedCount … now, the recent ones
//   └── "history"  : Y.Map     { archived: n }  versions 0 … n-1 are archived
//
// Indexes never move: version 412 is version 412 whether the CRDT or the
// archive holds it. What still needs the CRDT's own history keeps working
// with no server: an offline device appends, a local file has its versions,
// track changes reads the versions since its last accept. What is kept:
//
// - at least KEEP_VERSIONS of the newest;
// - every version since track changes' `since`, so a pending revision still
//   says who made it with no archive read, unless the CRDT holds more than
//   KEEP_AT_MOST: a document nobody reviews must not grow without end. The
//   timeline then reads the archive for the authors; a reader that does not
//   (an agent reading the document) shows them by the latest edit;
// - the cut is at a keyframe, so the first version kept reads with no help.
//
// A published version is pinned by index. Before it is archived, its text is
// written into the pin (pinText), so the public page never needs the archive.
//
// What the archived versions add to answers worked out from every version
// (status, line credit, the timeline's counts) is kept as running totals in
// the CRDT (history-totals.ts). No answer reads the whole archive: one
// version's text reads from its keyframe (at most KEYFRAME_EVERY rows), and
// the timeline reads its newest TIMELINE_VERSIONS.

import * as Y from "yjs";
import type { TimelineVersion } from "./doc-events";
import { heldSteps, historyTotals, setHistoryTotals, walkTotals, type VersionStep } from "./history-totals";
import { pinnedText, pinnedVersion, pinText } from "./publish-pin";
import { readReview } from "./review-state";
import {
  ArchivedVersionError,
  archivedCount,
  contentsOf,
  dropStoredVersions,
  keyframeOf,
  setArchivedCount,
  storedVersions,
  versionMeta,
  type VersionEntry,
} from "./versions";

/** The newest versions a CRDT always keeps. */
export const KEEP_VERSIONS = 50;
/** Archive once the CRDT holds more than this: twice what it keeps, so a save archives a batch, not one at a time. */
export const ARCHIVE_AT = 2 * KEEP_VERSIONS;
/** Past this many, versions go even when track changes would keep them. */
export const KEEP_AT_MOST = 200;

/** The newest versions the timeline lists; older ones come a page at a time. */
export const TIMELINE_VERSIONS = 200;

/** A version as the archive holds it: its index in the whole history, the entry the CRDT stored, and the timeline's change count through it. */
export interface ArchivedVersion {
  index: number;
  entry: VersionEntry;
  /** The timeline's change events (edits, property changes) of versions 1 to this one. */
  changes: number;
}

export interface ArchivePolicy {
  keep?: number;
  at?: number;
  most?: number;
}

/**
 * Move the oldest versions out of `doc`, if it holds enough to: returns them,
 * for the caller to write to the archive before it saves `doc`, and nothing
 * when there is nothing to move. Takes them out of `doc` in one transaction.
 */
export function archiveOldVersions(doc: Y.Doc, policy: ArchivePolicy = {}): ArchivedVersion[] {
  const keep = policy.keep ?? KEEP_VERSIONS;
  const at = policy.at ?? ARCHIVE_AT;
  const most = policy.most ?? KEEP_AT_MOST;
  const entries = storedVersions(doc);
  if (entries.length <= at) return [];
  const base = archivedCount(doc);

  // The furthest the cut may go: past the newest `keep`, never.
  let limit = entries.length - keep;
  // Track changes reads the versions from `since` on. Keep them, up to `most`.
  const since = readReview(doc)?.since;
  if (since !== undefined && since >= base && entries.length <= most) limit = Math.min(limit, since - base);

  // The newest keyframe the cut may stop at: the first version kept.
  let cut = limit;
  while (cut > 0 && entries[cut].full === undefined) cut--;
  if (cut <= 0) return [];

  // What the versions going add to the totals, walked from the first one to
  // the first one kept: the totals are as of that one.
  const contents = contentsOf(entries.slice(0, cut + 1));
  const steps = contents.map((content, i) => ({ meta: versionMeta(entries[i], base + i), content }));
  const { totals, changes } = walkTotals(historyTotals(doc)!, steps);
  const archived = entries.slice(0, cut).map((entry, i) => ({ index: base + i, entry: wholeAtKeyframe(entry, base + i, contents[i]), changes: changes[i] }));
  doc.transact(() => {
    const pin = pinnedVersion(doc);
    if (pin !== null && pin < base + cut && pinnedText(doc) === null) pinText(doc, pin, contents[pin - base]);
    dropStoredVersions(doc, cut);
    setArchivedCount(doc, base + cut);
    setHistoryTotals(doc, totals);
  });
  return archived;
}

/**
 * A reader of the archive starts at a keyframe, so what goes there is stored
 * whole. Two versions written at once can leave a patch at that index.
 */
function wholeAtKeyframe(entry: VersionEntry, index: number, content: string): VersionEntry {
  if (entry.full !== undefined || keyframeOf(index) !== index) return entry;
  const { patch: _patch, ...rest } = entry;
  return { ...rest, full: content };
}

/** Archive rows a reader needs: from `from` up to, not including, `below`. */
export interface ArchiveRange {
  from: number;
  below: number;
}

/**
 * The archive rows a reader of `doc` needs for the texts of versions `texts`
 * and every version from `from` (`null`: none) to `to` (the newest when
 * absent): for each, from its keyframe. Nothing for a version the CRDT holds.
 */
export function archiveRanges(doc: Y.Doc, need: { texts?: readonly number[]; from?: number | null; to?: number }): ArchiveRange[] {
  const base = archivedCount(doc);
  const ranges: ArchiveRange[] = [];
  for (const i of need.texts ?? []) if (i >= 0 && i < base) ranges.push({ from: keyframeOf(i), below: i + 1 });
  if (need.from !== undefined && need.from !== null && need.from < base) {
    ranges.push({ from: keyframeOf(Math.max(need.from, 0)), below: Math.min(base, (need.to ?? base) + 1) });
  }
  return mergeRanges(ranges);
}

/** Ranges sorted, with those that overlap or touch made one. */
export function mergeRanges(ranges: readonly ArchiveRange[]): ArchiveRange[] {
  const out: ArchiveRange[] = [];
  for (const r of [...ranges].sort((a, b) => a.from - b.from)) {
    const last = out.at(-1);
    if (last && r.from <= last.below) last.below = Math.max(last.below, r.below);
    else out.push({ ...r });
  }
  return out;
}

/**
 * Versions `from` to `to` with their text, from the CRDT and from `archived`
 * (rows from the keyframe of `from`, as archiveRanges asks). Throws
 * ArchivedVersionError when `archived` does not hold them.
 */
export function stepsBetween(archived: readonly ArchivedVersion[], doc: Y.Doc, from: number, to: number): VersionStep[] {
  const base = archivedCount(doc);
  if (from < 0 || from > to) throw new Error(`No versions ${from} to ${to}`);
  if (from >= base) return heldSteps(doc).filter((s) => s.meta.index >= from && s.meta.index <= to);
  const start = keyframeOf(from);
  const last = Math.min(to, base - 1);
  const rows = archived.filter((a) => a.index >= start && a.index <= last).sort((a, b) => a.index - b.index);
  // Not all there (or not read at all): the caller reads the archive and asks again.
  if (rows.length !== last - start + 1 || rows.some((a, i) => a.index !== start + i)) throw new ArchivedVersionError(from);
  // A keyframe stored whole is where a text is rebuilt from; one that is not is a broken archive.
  if (rows[0].entry.full === undefined) throw new Error(`Version ${start} is not stored whole`);
  const entries = to >= base ? [...rows.map((r) => r.entry), ...storedVersions(doc).slice(0, to - base + 1)] : rows.map((r) => r.entry);
  const contents = contentsOf(entries);
  return entries
    .map((e, i) => ({ meta: versionMeta(e, start + i), content: contents[i] }))
    .slice(from - start);
}

/**
 * A version's text, from the CRDT or, for an archived one, from `archived`:
 * the archive's rows from its keyframe up to it. Throws ArchivedVersionError
 * when `archived` does not hold them.
 */
export function versionText(archived: readonly ArchivedVersion[], doc: Y.Doc, index: number): string {
  const count = archivedCount(doc) + storedVersions(doc).length;
  if (index < 0 || index >= count) throw new Error(`No version ${index}`);
  return stepsBetween(archived, doc, index, index)[0].content;
}

/** A step as the timeline and track changes read versions. */
export function timelineVersion(step: VersionStep): TimelineVersion {
  const { index, at, author, agents, mixed, onDisk } = step.meta;
  return { index, at, content: step.content, author, agents, mixed, ...(onDisk && { onDisk }) };
}

/**
 * The versions a reader of changes since version `since` walks: `since`, and
 * every version from `window` on (`window - 1` too, as the text before it).
 * A `since` older than that is followed by version `window - 1` with no
 * writer: the changes made between them are known, who made them is not, so
 * nobody is named. Pass archived rows for archiveRanges({ texts: [since], from: window - 1 }).
 */
export function versionsSince(archived: readonly ArchivedVersion[], doc: Y.Doc, since: number, window: number): TimelineVersion[] {
  const latest = archivedCount(doc) + storedVersions(doc).length - 1;
  const anchor = Math.max(window - 1, 0);
  if (since >= anchor) return stepsBetween(archived, doc, since, latest).map(timelineVersion);
  const [before] = stepsBetween(archived, doc, since, since);
  const [gap, ...rest] = stepsBetween(archived, doc, anchor, latest);
  return [timelineVersion(before), { index: gap.meta.index, at: gap.meta.at, content: gap.content }, ...rest.map(timelineVersion)];
}

/** Where the timeline's newest TIMELINE_VERSIONS start, for a document of `count` versions, or a page of them ending before `before`. */
export function timelineWindow(count: number, before: number = count): number {
  return Math.max(0, Math.min(before, count) - TIMELINE_VERSIONS);
}
