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
//
// Text taken out leaves no trace of who took it, nor does a line split in two
// say so in its words. So an editor also writes down where it did that ("cuts"),
// for a line nobody typed new words in.

import * as Y from "yjs";
import { getMarkdown, markdownClients } from "./crdt";
import { diffTokens } from "./diff";
import { align, blocksOf, sourceOf, takeBlocks } from "./review-blocks";
import { appendVersion, versionContent, versionCount, type VersionCredit } from "./versions";

const TYPISTS_KEY = "typists";
const CUTS_KEY = "cuts";

function typists(doc: Y.Doc): Y.Map<string> {
  return doc.getMap<string>(TYPISTS_KEY);
}

/** Who took text out, or broke a line, and where: `<client>/<place>` to their name. A place moves with the text around it. */
function cuts(doc: Y.Doc): Y.Map<string> {
  return doc.getMap<string>(CUTS_KEY);
}

function offsetOf(doc: Y.Doc, key: string): number | null {
  const place = Y.createRelativePositionFromJSON(JSON.parse(key.slice(key.indexOf("/") + 1)));
  return Y.createAbsolutePositionFromRelativePosition(place, doc)?.index ?? null;
}

/**
 * Where in the text one change took words out, joined two or broke a line.
 * Space alone at the end or start of a line is an editor tidying the markdown,
 * far from what is typed in it, and is nobody's doing.
 */
function cutsIn(event: Y.YTextEvent, text: string): number[] {
  const inLine = (from: number, to: number): boolean => /[^\n]/.test(text.charAt(from - 1)) && /[^\n]/.test(text.charAt(to));
  const found: number[] = [];
  let at = 0;
  for (let item = event.target._start; item !== null; item = item.right) {
    const said = item.content instanceof Y.ContentString ? item.content.str : "";
    if (item.deleted) {
      if (event.deletes(item) && !event.adds(item) && (/\S/.test(said) || inLine(at, at))) found.push(at);
      continue;
    }
    if (!item.countable) continue;
    const end = at + item.length;
    if (event.adds(item) && (/\n/.test(said) || !/\S/.test(said)) && inLine(at, end)) found.push(at, end);
    at = end;
  }
  return found;
}

/** Note where `name`, whose client this is, took text out or broke a line. Once a line is enough. */
export function noteCuts(doc: Y.Doc, name: string, event: Y.YTextEvent): void {
  const text = getMarkdown(doc);
  const found = cutsIn(event, text);
  if (found.length === 0) return;
  const lineOf = (offset: number): number => text.lastIndexOf("\n", offset - 1);
  const client = `${doc.clientID}/`;
  const noted = new Set([...cuts(doc).keys()].filter((k) => k.startsWith(client)).map((k) => lineOf(offsetOf(doc, k) ?? 0)));
  doc.transact(() => {
    for (const offset of found) {
      if (noted.has(lineOf(offset))) continue;
      noted.add(lineOf(offset));
      // At the very end there is no next character to hold on to: the one before, then.
      const place = Y.createRelativePositionFromTypeIndex(event.target, offset, offset === text.length ? -1 : 0);
      cuts(doc).set(client + JSON.stringify(place), name);
    }
  });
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
  const client = String(doc.clientID);
  const maps = [typists(doc), cuts(doc)];
  const onChange = (event: Y.YMapEvent<string>): void => {
    const gone = [...event.changes.keys].filter(([key, { action }]) => action === "delete" && key.split("/")[0] === client);
    if (gone.length === 0 || versionCount(doc) === 0) return;
    if (versionContent(doc, versionCount(doc) - 1) === getMarkdown(doc)) return;
    doc.transact(() => gone.forEach(([key, { oldValue }]) => event.target.set(key, oldValue)));
  };
  for (const map of maps) map.observe(onChange);
  return () => maps.forEach((map) => map.unobserve(onChange));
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

  const cutAt = [...cuts(doc)].flatMap(([key, name]) => {
    const offset = offsetOf(doc, key);
    return offset === null ? [] : [{ offset, name }];
  });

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
        // Nor does what is left of a word that was cut.
        else if (!oldWords.has(word[0]) && !isSubsequence(word[0], lost) && !cutAt.some((x) => x.offset >= from && x.offset <= from + word[0].length)) found.add(null);
      }
      at += part.value.length;
      lost = "";
    }
    return found.size === 0 ? undefined : found.has(null) ? null : [...found].sort().join(" + ");
  };
  const inserted = new Map(alignment.changed.map(({ c, a }) => [c, insertedBy(c, a)]));

  /** Who took text out, or broke a line, from one offset to another. */
  const cutBy = (from: number, to: number): string | undefined => {
    const found = new Set(cutAt.filter((x) => x.offset >= from && x.offset <= to).map((x) => x.name));
    return found.size === 0 ? undefined : [...found].sort().join(" + ");
  };
  const startOf = (c: number): number => (c < now.units.length ? lineStarts[now.ranges![c].start] : text.length);
  const endOf = (c: number): number => (c < 0 ? 0 : startOf(c) + sourceOf(now, c).length);

  // Where no editor said: whoever is typing, when that is one person and nobody unknown writes too.
  const typing = [...new Set(names.values())];
  const deletedBy = typing.length === 1 && ![...inserted.values()].includes(null) ? typing[0] : null;
  const authorOf = (c: number): string | null => {
    const author = inserted.get(c);
    return author === undefined ? (cutBy(startOf(c), endOf(c)) ?? deletedBy) : author;
  };
  const holds = (left: string, was: string): boolean => left.includes(was) || (left !== "" && isSubsequence(left, was));
  /** Who took out the blocks that were before block `c`, joined them to the one on either side, or cut them down to it. */
  const removerOf = (c: number): string | null => {
    const gone = alignment.removed.get(c)!;
    const joined = [c - 1, c].find((n) => n >= 0 && n < now.units.length && gone.every((a) => holds(sourceOf(now, n), sourceOf(before, a))));
    return cutBy(endOf(c - 1), startOf(c)) ?? (joined === undefined ? undefined : cutBy(startOf(joined), endOf(joined))) ?? deletedBy;
  };

  const authors = new Set([...inserted.keys()].map(authorOf));
  for (const c of alignment.removed.keys()) authors.add(removerOf(c));
  if (authors.size === 0) authors.add(cutBy(0, text.length) ?? deletedBy);
  const done = new Set<string | null>();
  return [...authors].map((author, i) => {
    done.add(author);
    if (i === authors.size - 1) return { author, text };
    return { author, text: takeBlocks(before, now, alignment, { unit: (c) => done.has(authorOf(c)), removal: (_, c) => done.has(removerOf(c)) }) };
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
    if (!recorded) return;
    typists(doc).clear();
    cuts(doc).clear();
  });
  return recorded;
}
