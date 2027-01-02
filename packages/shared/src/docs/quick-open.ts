// Finding a file by a few letters of its name (⌘P): which of a vault's
// documents a few typed words mean, the closest first.
//
// It reads names and folders, never the text: what is in a document is what
// the sidebar's search is for, and that one has to ask the server.

import type { LinkableDoc } from "./doc-links";

/** How many files the list shows. More than this and another letter is quicker than scrolling. */
export const QUICK_OPEN_SHOWN = 50;

/** As compared: a Mac's file names come with their accents apart from the letters. */
const plain = (s: string) => s.normalize("NFKC").toLowerCase();

/** Where the letters of `word` stand in `text`, in order but not side by side ("lnch" in "launch"). */
function scattered(text: string, word: string): boolean {
  let at = 0;
  for (const letter of word) {
    const found = text.indexOf(letter, at);
    if (found < 0) return false;
    at = found + letter.length;
  }
  return true;
}

/** Does `word` stand at the start of one of the words of `text`? */
function startsAWord(text: string, word: string): boolean {
  for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + 1)) {
    if (at === 0 || !/[\p{L}\p{N}]/u.test(text[at - 1])) return true;
  }
  return false;
}

/** A word that is only there letter by letter: farther than any that is there whole. */
const SCATTERED = 4;

/** How far one typed word is from a document: 0 is closest, null is not it. */
function distance(title: string, path: string, word: string): number | null {
  if (title.startsWith(word)) return 0;
  if (startsAWord(title, word)) return 1;
  if (title.includes(word)) return 2;
  if (path.includes(word)) return 3;
  return scattered(title, word) ? SCATTERED : null;
}

/**
 * The documents `query` means, closest first. Every word of it has to fit, in
 * the title or the path, in any order; letters that are not side by side count
 * only when nothing has the words whole. Between two as close, the one opened
 * more recently comes first (`recent`, newest first). With nothing typed, the
 * recent ones, then the rest by name.
 */
export function quickOpen<T extends LinkableDoc>(docs: readonly T[], query: string, recent: readonly string[]): T[] {
  const words = plain(query).split(/[\s/]+/).filter(Boolean);
  const openedAt = new Map(recent.map((id, i) => [id, i]));
  const found: { doc: T; far: number; whole: boolean; opened: number }[] = [];
  for (const doc of docs) {
    const title = plain(doc.title || "Untitled");
    const path = plain(doc.path ?? "");
    let far = 0;
    let whole = true;
    for (const word of words) {
      const d = distance(title, path, word);
      if (d === null) {
        far = -1;
        break;
      }
      far += d;
      if (d === SCATTERED) whole = false;
    }
    if (far >= 0) found.push({ doc, far, whole, opened: openedAt.get(doc.id) ?? recent.length });
  }
  const anyWhole = found.some((f) => f.whole);
  return found
    .filter((f) => f.whole || !anyWhole)
    .sort((a, b) => a.far - b.far || a.opened - b.opened || a.doc.title.localeCompare(b.doc.title, undefined, { numeric: true }))
    .slice(0, QUICK_OPEN_SHOWN)
    .map((f) => f.doc);
}
