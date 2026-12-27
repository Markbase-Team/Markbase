import type { Doc as YDoc } from "yjs";
import {
  archiveRanges,
  changesThrough,
  eventsOfVersions,
  getMarkdown,
  readReview,
  revisionsOf,
  stepsBetween,
  timelineOf,
  timelineVersion,
  timelineWindow,
  versionCount,
  versionsSince,
  versionText,
  type ArchivedVersion,
  type ArchiveRange,
  type DocEvent,
  type PendingRevisions,
  type StoredDocEvent,
  type Timeline,
  type TimelineConfirmation,
  type TimelineVersion,
} from "@markbase/shared/docs";

// A document's timeline as the server answers it, reading a bounded part of
// its history whatever its age: the newest TIMELINE_VERSIONS versions, and
// the text of any older version it names (the last check, a baseline), from
// its keyframe. What the older versions add (who made the document, the
// change count) comes from the running totals (history-totals.ts). Older
// versions are listed a page at a time (`olderTimelineEvents`).
//
// Each answer comes in two steps, as readDocWithArchive asks: which archive
// rows it needs (`…Need`), then the answer from the doc and those rows.

/** What the timeline answer is asked from, besides the document. */
export interface TimelineAsk {
  /** Whose revisions to work out, by the name versions credit (personOf). */
  viewer: string;
  confirmations: readonly TimelineConfirmation[];
  external: readonly StoredDocEvent[];
  repository: string | null;
}

/** The archive rows the timeline needs: the listed versions, and the texts of the last check and the baselines. */
export function timelineNeed(doc: YDoc, ask: { viewer: string; checkVersion: number | null; since: number | null }): ArchiveRange[] {
  const anchor = Math.max(timelineWindow(versionCount(doc)) - 1, 0);
  const review = readReview(doc, ask.viewer);
  const texts = [ask.checkVersion, ask.since, review?.since ?? null].filter((v): v is number => v !== null);
  return archiveRanges(doc, { texts, from: anchor });
}

/**
 * The versions a reader of changes since `since` walks (versionsSince), or
 * the newest ones listed when `since` is not a version of this document.
 */
export function versionsFrom(doc: YDoc, archived: readonly ArchivedVersion[], since: number, listed: readonly TimelineVersion[]): readonly TimelineVersion[] {
  const count = versionCount(doc);
  if (since < 0 || since >= count) return listed;
  return versionsSince(archived, doc, since, timelineWindow(count));
}

/** The newest versions the timeline lists, with the one before them first when they do not start at version 0. */
export function listedVersions(doc: YDoc, archived: readonly ArchivedVersion[]): TimelineVersion[] {
  const count = versionCount(doc);
  if (count === 0) return [];
  return stepsBetween(archived, doc, Math.max(timelineWindow(count) - 1, 0), count - 1).map(timelineVersion);
}

/** The timeline from the doc and the rows timelineNeed named, with the pending revisions. */
export function timelineAnswer(doc: YDoc, archived: readonly ArchivedVersion[], ask: TimelineAsk): { timeline: Timeline; pending: PendingRevisions; listed: TimelineVersion[]; markdown: string } {
  const count = versionCount(doc);
  const window = timelineWindow(count);
  const anchor = Math.max(window - 1, 0);
  const listed = listedVersions(doc, archived);
  const markdown = getMarkdown(doc);

  // A check older than the versions listed: its text from its keyframe, and
  // the changes since it from the counts kept with the versions.
  const last = ask.confirmations.at(-1) ?? null;
  const old = last !== null && last.version < anchor && last.version < count;
  const checkText = old ? versionText(archived, doc, last.version) : undefined;
  let versionChangesSinceCheck: number | undefined;
  if (old) {
    const atCheck = changesThrough(doc, last.version) ?? archived.find((a) => a.index === last.version)!.changes;
    versionChangesSinceCheck = changesThrough(doc, count - 1)! - atCheck;
  }

  const timeline = timelineOf({
    versions: listed,
    anchored: window > 0,
    ...(window > 0 ? { older: window } : {}),
    confirmations: ask.confirmations,
    external: ask.external,
    markdown,
    repository: ask.repository,
    ...(checkText === undefined ? {} : { checkText }),
    ...(versionChangesSinceCheck === undefined ? {} : { versionChangesSinceCheck }),
  });
  const review = readReview(doc, ask.viewer);
  const pending = revisionsOf(doc, ask.viewer, review ? versionsFrom(doc, archived, review.since, listed) : listed);
  return { timeline, pending, listed, markdown };
}

/** The archive rows a page of older timeline events needs: versions before `before`, from the one before the page. */
export function olderTimelineNeed(doc: YDoc, before: number): ArchiveRange[] {
  const end = Math.min(before, versionCount(doc));
  const start = timelineWindow(versionCount(doc), before);
  return end <= start ? [] : archiveRanges(doc, { from: Math.max(start - 1, 0), to: end - 1 });
}

/** The events of the TIMELINE_VERSIONS versions before `before`, oldest first, and where the page before them ends. */
export function olderTimelineEvents(doc: YDoc, archived: readonly ArchivedVersion[], before: number): { events: DocEvent[]; older?: number } {
  const count = versionCount(doc);
  const end = Math.min(before, count);
  const start = timelineWindow(count, before);
  if (end <= start) return { events: [] };
  const versions = stepsBetween(archived, doc, Math.max(start - 1, 0), end - 1).map(timelineVersion);
  return { events: eventsOfVersions(versions, start > 0), ...(start > 0 ? { older: start } : {}) };
}
