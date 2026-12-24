import type { Doc as YDoc } from "yjs";
import { getMarkdown, lastMeaningfulChangeOf, listVersions, versionContents, type MeaningfulChange, type VersionMeta } from "@markbase/shared/docs";

/**
 * The document's markdown and the last version that changed what it says,
 * from its CRDT alone: the versions the server archived count through the
 * totals the CRDT keeps of them (history-totals.ts), so no archive read.
 */
export function textAndChange(doc: YDoc): { markdown: string; changed: MeaningfulChange | null } {
  return { markdown: getMarkdown(doc), changed: lastMeaningfulChangeOf(doc) };
}

/** The versions the CRDT holds, with their text and their index in the whole history. */
export function ownHistory(doc: YDoc): (VersionMeta & { content: string })[] {
  const contents = versionContents(doc);
  return listVersions(doc).map((v, i) => ({ ...v, content: contents[i] }));
}
