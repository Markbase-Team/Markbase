// Where words selected on the page are in the markdown they were drawn from,
// and back. The page shows "the plan" for "the **plan**", and a space where a
// paragraph is wrapped, so the words alone are often not in the markdown.

import type { Node } from "prosemirror-model";
import { docText, quoteAsRead, quoteRangeIn } from "./anchors";
import { offsetForQuote } from "./doc-comments";
import { entityText } from "./markdown";
import type { Anchor } from "./types";

/** Markdown the page does not show as text, longest first. */
const MARKUP = [
  /!\[[^\]\n]*\]\([^)\n]*\)/, // an image
  /\[@[^\]\n]*\]\(agent:[^)\n]*\)/, // a mention, which a selection leaves out
  /\]\([^)\n]*\)|\]\[[^\]\n]*\]/, // the end of a link
  /<\/?[a-zA-Z][^>\n]*>/, // a tag
  /\n[ \t]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t:|-]*)?(?=\n)/, // the line under a table's header
  /\n[ \t]*(?:```|~~~)[^\n]*/, // a code fence
  /\n[ \t]*(?:(?:>|#{1,6}|[-*+](?:[ \t]+\[[ xX]\])?|\d+[.)])[ \t]+)*/, // a new line, with what starts it
  /[\\*_~`=[\]|]/,
]
  .map((r) => r.source)
  .join("|");

const ENTITY = /&(?:#\d+|#[xX][\da-fA-F]+|[a-zA-Z][\da-zA-Z]*);/y;
const isSpace = (ch: string | undefined): boolean => ch !== undefined && /\s/.test(ch);

/**
 * Reads markdown from `from` beside page text from `shownFrom` until either
 * ends, and says how far it got in both. Null when they stop saying the same.
 */
function readTogether(source: string, from: number, shown: string, shownFrom: number): { at: number; i: number } | null {
  const markup = new RegExp(MARKUP, "y");
  let at = from;
  let i = shownFrom;
  while (i < shown.length && at < source.length) {
    if (isSpace(shown[i])) {
      // A space on the page is a space, a line break or the edge of a block here.
      const start = at;
      for (;;) {
        markup.lastIndex = at;
        const skipped = isSpace(source[at]) && source[at] !== "\n" ? 1 : (markup.exec(source)?.[0].length ?? 0);
        if (skipped === 0 || (source[at] === shown[i + 1] && isSpace(source[at - 1]))) break;
        at += skipped;
      }
      if (at === start) return null;
      while (isSpace(shown[i])) i++;
      continue;
    }
    if (source[at] === shown[i]) {
      at++;
      i++;
      continue;
    }
    ENTITY.lastIndex = at;
    const entity = ENTITY.exec(source)?.[0];
    const text = entity ? entityText(entity) : "";
    if (entity && text !== entity && shown.startsWith(text, i)) {
      at += entity.length;
      i += text.length;
      continue;
    }
    markup.lastIndex = at;
    const skipped = markup.exec(source)?.[0].length ?? 0;
    if (skipped === 0) return null;
    at += skipped;
  }
  return { at, i };
}

/** Where words selected on the page are in the document's markdown; null when they are not there. */
export function offsetForShownQuote(source: string, selected: string): { from: number; to: number } | null {
  const shown = selected.trim();
  if (!shown) return null;
  const exact = offsetForQuote(source, shown);
  if (exact) return exact;
  for (let from = 0; from < source.length; from++) {
    if (source[from] !== shown[0] && source[from] !== "&") continue;
    const end = readTogether(source, from, shown, 0);
    if (end?.i === shown.length) return { from, to: end.at };
  }
  return null;
}

/** Where a passage of the document's markdown is on the page. It may start or end inside bold text or a link. */
export function shownRangeIn(doc: Node, markdown: string): Anchor | null {
  const whole = quoteRangeIn(doc, markdown) ?? quoteRangeIn(doc, quoteAsRead(markdown));
  if (whole || !markdown) return whole;
  const page = docText(doc);
  for (let from = 0; from < page.length; from++) {
    if (page[from] !== markdown[0] && markdown[0] !== "&") continue;
    const end = readTogether(markdown, 0, page, from);
    if (end?.at === markdown.length) return quoteRangeIn(doc, page.slice(from, end.i));
  }
  return null;
}
