// Which version of a document is published.
//
// Publishing pins a VERSION, not the live text: the public page shows what was
// approved, and keeps showing it while the document goes on being edited. The
// pin is one number — an index into the version log — kept in the same Y.Doc
// as the content and the versions it points into:
//
//   Y.Doc
//   ├── "source"   : Y.Text
//   ├── "versions" : Y.Array
//   └── "publish"  : Y.Map   — { version: <index> }
//
// In the CRDT rather than a column for the reason the versions are: it travels
// with the document, and it can only ever point at a version that is there.
// Version indices are stable — the log is append-only, and archiving old
// versions (version-archive.ts) writes a pinned one's text into the pin first.

import * as Y from "yjs";
import { getMarkdown } from "./crdt";
import { versionContent, versionCount } from "./versions";

const PUBLISH_KEY = "publish";
const VERSION_FIELD = "version";
/** The text published, when it is the accepted text (track changes) rather than the pinned version's. */
const TEXT_FIELD = "text";

/** The pinned version's index, or null when nothing is pinned (or the pin is out of range). */
export function pinnedVersion(doc: Y.Doc): number | null {
  const pin = doc.getMap<number | string>(PUBLISH_KEY).get(VERSION_FIELD);
  if (typeof pin !== "number" || !Number.isInteger(pin)) return null;
  return pin >= 0 && pin < versionCount(doc) ? pin : null;
}

/** Pin version `index` as the published one. */
export function pinVersion(doc: Y.Doc, index: number): void {
  if (!Number.isInteger(index) || index < 0 || index >= versionCount(doc)) {
    throw new Error(`No version ${index}`);
  }
  const map = doc.getMap<number | string>(PUBLISH_KEY);
  doc.transact(() => {
    map.set(VERSION_FIELD, index);
    map.delete(TEXT_FIELD);
  });
}

/**
 * Publish `text` (the accepted text: track changes keeps revisions nobody
 * accepted off the public page), recorded against version `index`, the one
 * current when it was published.
 */
export function pinText(doc: Y.Doc, index: number, text: string): void {
  pinVersion(doc, index);
  doc.getMap<number | string>(PUBLISH_KEY).set(TEXT_FIELD, text);
}

/** The text published with the pin, when it was written into it; null when the pin names a version only. */
export function pinnedText(doc: Y.Doc): string | null {
  const text = doc.getMap<number | string>(PUBLISH_KEY).get(TEXT_FIELD);
  return typeof text === "string" ? text : null;
}

/**
 * What the public page shows: the pinned version, or — for a document
 * published before pins existed — the text as it stands.
 */
export function publishedMarkdown(doc: Y.Doc): string {
  const pin = pinnedVersion(doc);
  if (pin === null) return getMarkdown(doc);
  return pinnedText(doc) ?? versionContent(doc, pin);
}

/** Has the document moved on since the version that is published? */
export function behindPublished(doc: Y.Doc): boolean {
  return pinnedVersion(doc) !== null && publishedMarkdown(doc) !== getMarkdown(doc);
}
