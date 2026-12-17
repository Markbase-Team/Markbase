import { flagRank, type FlagEvidenceView, type FlagView } from "@markbase/shared/docs";

// Side by side: a flag names a passage in this document and one in another.
// These say which is which, which flag to show first, and find a quoted
// passage in a document as it is drawn.

export interface FlagSides {
  /** The passage in the document on screen. */
  mine: FlagEvidenceView | null;
  /** The passage in the other document: what the compare view shows. */
  theirs: FlagEvidenceView | null;
}

const quoted = (e: FlagEvidenceView): boolean => Boolean(e.doc_id && e.quote);

export function sidesOf(flag: FlagView, docId: string): FlagSides {
  return {
    mine: flag.evidence.find((e) => quoted(e) && e.doc_id === docId) ?? null,
    theirs: flag.evidence.find((e) => quoted(e) && e.doc_id !== docId) ?? null,
  };
}

/** The flag to compare: the one asked for while it can be, else the worst that names another document. */
export function flagToCompare(flags: readonly FlagView[], docId: string, asked: string | null): FlagView | null {
  const comparable = flags.filter((f) => sidesOf(f, docId).theirs !== null);
  return comparable.find((f) => f.id === asked) ?? [...comparable].sort((a, b) => flagRank(a.kind) - flagRank(b.kind))[0] ?? null;
}

const collapse = (s: string): string => s.replace(/\s+/g, " ").trim();

/**
 * What to look for on the page: a quote is the document's markdown, the page
 * shows it drawn. The marks go, a link keeps its words, and the longest piece
 * between line breaks and table bars is the one most surely on the page.
 */
export function quoteProbe(quote: string): string {
  const text = quote
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s*(?:[-*+]|#{1,6}|>|\d+\.)\s+/gm, "")
    .replace(/[*`]/g, "");
  const pieces = text.split(/\n|\|/).map(collapse);
  return pieces.reduce((best, piece) => (piece.length > best.length ? piece : best), "");
}

/**
 * Mark the quoted passage in a drawn document and return the mark, or null
 * when the passage is not there. The passage may cross elements (bold, code),
 * so the search runs over the text of all of them, spaces collapsed.
 */
export function markPassage(root: HTMLElement, quote: string): HTMLElement | null {
  const probe = quoteProbe(quote).toLowerCase();
  if (!probe) return null;

  // Every kept character, and where it is in the page.
  const at: { node: Text; offset: number }[] = [];
  let text = "";
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const value = node.data;
    for (let i = 0; i < value.length; i++) {
      const space = /\s/.test(value[i]!);
      if (space && (text === "" || text.endsWith(" "))) continue;
      text += space ? " " : value[i]!.toLowerCase();
      at.push({ node, offset: i });
    }
  }

  const start = text.indexOf(probe);
  if (start < 0) return null;
  const first = at[start]!;
  const last = at[start + probe.length - 1]!;
  const range = root.ownerDocument.createRange();
  range.setStart(first.node, first.offset);
  range.setEnd(last.node, last.offset + 1);
  const mark = root.ownerDocument.createElement("mark");
  mark.className = "flag-compare-mark";
  mark.appendChild(range.extractContents());
  range.insertNode(mark);
  return mark;
}
