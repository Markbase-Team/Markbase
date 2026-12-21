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

import * as Y from "yjs";
import { pinnedText, pinnedVersion, pinText } from "./publish-pin";
import { readReview } from "./review-state";
import {
  ArchivedVersionError,
  archivedCount,
  contentsOf,
  dropStoredVersions,
  setArchivedCount,
  storedVersions,
  versionContent,
  versionMeta,
  type VersionEntry,
  type VersionMeta,
} from "./versions";

/** The newest versions a CRDT always keeps. */
export const KEEP_VERSIONS = 50;
/** Archive once the CRDT holds more than this: twice what it keeps, so a save archives a batch, not one at a time. */
export const ARCHIVE_AT = 2 * KEEP_VERSIONS;
/** Past this many, versions go even when track changes would keep them. */
export const KEEP_AT_MOST = 200;

/** A version as the archive holds it: its index in the whole history and the entry the CRDT stored. */
export interface ArchivedVersion {
  index: number;
  entry: VersionEntry;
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

  const archived = entries.slice(0, cut).map((entry, i) => ({ index: base + i, entry }));
  doc.transact(() => {
    const pin = pinnedVersion(doc);
    if (pin !== null && pin < base + cut && pinnedText(doc) === null) pinText(doc, pin, versionContent(doc, pin));
    dropStoredVersions(doc, cut);
    setArchivedCount(doc, base + cut);
  });
  return archived;
}

/** One version with its text: what a reader of the whole history gets. */
export interface VersionWithText extends VersionMeta {
  content: string;
}

/**
 * Every version, oldest first: the archived ones (`archived`, from index 0,
 * as the archive gives them) and then the CRDT's own.
 *
 * The archive must hold every version below archivedCount: an archive read
 * that came back short (a version missing) throws rather than number the rest
 * wrong.
 */
export function wholeHistory(archived: readonly ArchivedVersion[], doc: Y.Doc): VersionWithText[] {
  const base = archivedCount(doc);
  const older = archived.filter((a) => a.index < base).sort((a, b) => a.index - b.index);
  if (older.length !== base || older.some((a, i) => a.index !== i)) {
    throw new Error(`The archive holds ${older.length} of this document's ${base} archived versions`);
  }
  const entries = [...older.map((a) => a.entry), ...storedVersions(doc)];
  const contents = contentsOf(entries);
  return entries.map((e, i) => ({ ...versionMeta(e, i), content: contents[i] }));
}

/**
 * A version's text, from the CRDT or, for an archived one, from `archived`:
 * the archive's versions from 0 up to at least `index`. Throws
 * ArchivedVersionError when `archived` does not hold them all.
 */
export function versionText(archived: readonly ArchivedVersion[], doc: Y.Doc, index: number): string {
  if (index >= archivedCount(doc)) return versionContent(doc, index);
  if (index < 0) throw new Error(`No version ${index}`);
  const upTo = archived.filter((a) => a.index <= index).sort((a, b) => a.index - b.index);
  // Not all there (or not read at all): the caller reads the archive and asks again.
  if (upTo.length !== index + 1 || upTo.some((a, i) => a.index !== i)) throw new ArchivedVersionError(index);
  return contentsOf(upTo.map((a) => a.entry)).at(-1)!;
}
