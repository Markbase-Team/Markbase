// Whose is the text no version has recorded yet?
//
// A version is recorded once typing settles, minutes after the first key.
// Until then the text is in the document and nobody is credited with it. When
// several write at once (two people, or a person and an agent on their
// computer), the version that comes next would credit all of it to whoever
// records it.
//
// Yjs keeps, for every character, the client that inserted it. So an editor
// writes down once whose client it is, and the new text can be told apart,
// block by block, by anyone holding the document. The names go once a version
// is recorded: by then the history says who wrote what. An editor that had
// written more by the time it hears of that puts its name back (keepTypist).

import * as Y from "yjs";
import { getMarkdown, markdownClients } from "./crdt";
import { diffTokens } from "./diff";
import { align, blocksOf, sourceOf, takeBlocks } from "./review-blocks";
import { appendVersion, versionContent, versionCount, type VersionCredit } from "./versions";

const TYPISTS_KEY = "typists";

function typists(doc: Y.Doc): Y.Map<string> {
  return doc.getMap<string>(TYPISTS_KEY);
}

/** Note that what this client writes into `doc` is `name`'s own typing. */
export function noteTypist(doc: Y.Doc, name: string): void {
  const map = typists(doc);
  const client = String(doc.clientID);
  if (map.get(client) !== name) map.set(client, name);
}

/**
 * Keep this client's name while it has typing no version holds. A version
 * recorded elsewhere, as for an agent's edit on the server, is of the text
 * that was saved there, and takes every name with it: what was typed here
 * since would be nobody's. Returns what stops it.
 */
export function keepTypist(doc: Y.Doc): () => void {
  const map = typists(doc);
  const client = String(doc.clientID);
  const onChange = (event: Y.YMapEvent<string>): void => {
    const gone = event.changes.keys.get(client);
    if (gone?.action !== "delete" || versionCount(doc) === 0) return;
    if (versionContent(doc, versionCount(doc) - 1) !== getMarkdown(doc)) noteTypist(doc, gone.oldValue as string);
  };
  map.observe(onChange);
  return () => map.unobserve(onChange);
}

/** Whether `part` is `whole` with some characters taken out. */
function isSubsequence(part: string, whole: string): boolean {
  let i = 0;
  for (const ch of whole) if (ch === part[i]) i++;
  return i === part.length;
}

/** One writer's edits that no version has yet. */
export interface UnrecordedEdit {
  /** Who typed it ("Jessie + Sam" when both did in one block); null when not known: a file edited on disk. */
  author: string | null;
  /** The document with this edit, and the ones before it in the list. */
  text: string;
}

/**
 * What was written since the last version, one edit per writer; the last one's
 * text is the document's. Empty when the last version says it all, or when
 * there is none.
 */
export function unrecordedEdits(doc: Y.Doc): UnrecordedEdit[] {
  const count = versionCount(doc);
  const text = getMarkdown(doc);
  if (count === 0) return [];
  const recorded = versionContent(doc, count - 1);
  if (recorded === text) return [];

  const names = typists(doc);
  const before = blocksOf(recorded);
  const now = blocksOf(text);
  if (names.size === 0 || !before.ranges || !now.ranges) return [{ author: null, text }];

  const clients = markdownClients(doc);
  const lineStarts = [0];
  for (const line of now.lines) lineStarts.push(lineStarts.at(-1)! + line.length + 1);
  const alignment = align(before.units, now.units);

  const oldWords = new Set(recorded.match(/\S+/g));
  /** Who wrote a block's new words; undefined when it has none, as when it only lost some or was split off another. */
  const insertedBy = (c: number, a: number | null): string | null | undefined => {
    const found = new Set<string | null>();
    let at = lineStarts[now.ranges![c].start];
    let lost = "";
    for (const part of diffTokens(a === null ? "" : sourceOf(before, a), sourceOf(now, c))) {
      if (part.removed) {
        lost = part.value;
        continue;
      }
      for (const word of part.added ? part.value.matchAll(/\S+/g) : []) {
        const from = at + word.index;
        const known = clients.slice(from, from + word[0].length).flatMap((client) => names.get(String(client)) ?? []);
        // A word reworked keeps some characters it had, and nobody may know their client any more: they do not count.
        if (known.length > 0) known.forEach((name) => found.add(name));
        else if (!oldWords.has(word[0]) && !isSubsequence(word[0], lost)) found.add(null);
      }
      at += part.value.length;
      lost = "";
    }
    return found.size === 0 ? undefined : found.has(null) ? null : [...found].sort().join(" + ");
  };
  const inserted = new Map(alignment.changed.map(({ c, a }) => [c, insertedBy(c, a)]));

  // Nothing says who deleted: whoever is typing, when that is one person and nobody unknown writes too.
  const typing = [...new Set(names.values())];
  const deletedBy = typing.length === 1 && ![...inserted.values()].includes(null) ? typing[0] : null;
  const authorOf = (c: number): string | null => {
    const author = inserted.get(c);
    return author === undefined ? deletedBy : author;
  };

  const authors = new Set([...inserted.keys()].map(authorOf));
  if (alignment.removed.size > 0 || authors.size === 0) authors.add(deletedBy);
  const done = new Set<string | null>();
  return [...authors].map((author, i) => {
    done.add(author);
    if (i === authors.size - 1) return { author, text };
    return { author, text: takeBlocks(before, now, alignment, { unit: (c) => done.has(authorOf(c)), removal: () => done.has(deletedBy) }) };
  });
}

/**
 * Record each writer's edits as a version of their own. `unknown` is the
 * credit for an edit whose writer is not known, `at` the time they all get,
 * `label` what to call the last one. False when there was nothing to record.
 */
export function recordEdits(
  doc: Y.Doc,
  edits: readonly UnrecordedEdit[],
  { unknown = {}, at = Date.now(), label }: { unknown?: VersionCredit; at?: number; label?: string } = {},
): boolean {
  let recorded = false;
  doc.transact(() => {
    edits.forEach(({ author, text }, i) => {
      const named = label !== undefined && i === edits.length - 1 ? { label } : {};
      recorded = appendVersion(doc, text, { ...(author === null ? unknown : { author }), ...named, at }) || recorded;
    });
    if (recorded) typists(doc).clear();
  });
  return recorded;
}
