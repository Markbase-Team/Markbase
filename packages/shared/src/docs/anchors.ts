import { Node } from "prosemirror-model";
import { markdownToDoc } from "./markdown";
import { docSchema } from "./schema";
import type { Anchor, DocJSON } from "./types";

// Quote anchoring. resolveQuoteToRange turns an agent's / reviewer's quoted
// text into a ProseMirror position range against the current document; the
// offset helpers convert between that range and positions in its plain text.
// (Comments themselves are anchored in the CRDT — see anchor.ts.)

// Build a flat string of the document's text with a single space at each block
// boundary — mirroring how the editor captures a selection with
// `doc.textBetween(from, to, " ")` — while recording the ProseMirror position of
// every real character. A positional gap between consecutive text nodes means we
// crossed a block boundary, so we emit the separator there.
type CharPos = { ch: string; pos: number };

function charPositions(doc: Node): CharPos[] {
  const chars: CharPos[] = [];
  let prevEnd = -1;
  doc.descendants((node, pos) => {
    if (node.isText && node.text) {
      if (prevEnd >= 0 && pos > prevEnd) chars.push({ ch: " ", pos: prevEnd });
      const text = node.text;
      for (let i = 0; i < text.length; i++) {
        chars.push({ ch: text[i]!, pos: pos + i });
      }
      prevEnd = pos + text.length;
    }
    return true;
  });
  return chars;
}

/**
 * Locate `quote` in the document's text and return its position range — using
 * the same block-separator convention the editor uses to capture selections, so
 * cross-block quotes resolve. Returns null when the quote isn't found (e.g. the
 * block was rewritten) — the caller treats that as an outdated/orphaned anchor.
 */
export function resolveQuoteToRange(
  docJson: DocJSON,
  quote: string
): Anchor | null {
  return quote ? quoteRangeIn(Node.fromJSON(docSchema, docJson), quote) : null;
}

/** The same, in a document already open: the editor's own, on every change. */
export function quoteRangeIn(doc: Node, quote: string): Anchor | null {
  if (!quote) return null;
  const chars = charPositions(doc);
  const fullText = chars.map((c) => c.ch).join("");
  const index = fullText.indexOf(quote);
  if (index === -1) return null;
  const startChar = chars[index];
  const endChar = chars[index + quote.length - 1];
  if (!startChar || !endChar) return null;
  return { from: startChar.pos, to: endChar.pos + 1, quote };
}

/** The document's flat text — the same block-separated projection anchors resolve against. */
export function docText(doc: Node): string {
  return charPositions(doc).map((c) => c.ch).join("");
}

/** What a passage of markdown reads as in the editor, to find it there: "**15%** off" is "15% off". */
export function quoteAsRead(markdown: string): string {
  return docText(markdownToDoc(markdown)).trim();
}

/** Where a caret can stand: each character's position, a textblock opening with "\n" and an image counting as one. */
function caretPlaces(doc: Node): CharPos[] {
  const places: CharPos[] = [];
  doc.descendants((node, pos) => {
    if (node.isTextblock) places.push({ ch: "\n", pos });
    else if (node.isText) for (let i = 0; i < node.text!.length; i++) places.push({ ch: node.text![i]!, pos: pos + i });
    else if (node.isInline) places.push({ ch: "\uFFFC", pos });
  });
  return places;
}

/**
 * The document as the caret moves through it, for keeping the caret where it is
 * when the content is replaced. Not `docText`, which leaves out images and empty
 * blocks: there, a caret beside an image or in an empty bullet has no offset of
 * its own, and came back on another line.
 */
export function caretText(doc: Node): string {
  return caretPlaces(doc).map((c) => c.ch).join("");
}

/** Offset into `caretText` of a caret at `pos`. */
export function posToCaretOffset(doc: Node, pos: number): number {
  return caretPlaces(doc).filter((c) => c.pos < pos).length;
}

/** Inverse of `posToCaretOffset`. Past the end is the end; before the first block is the document's start. */
export function caretOffsetToPos(doc: Node, offset: number): number {
  const places = caretPlaces(doc);
  const before = places[Math.min(offset, places.length) - 1];
  return before ? before.pos + 1 : 0;
}
