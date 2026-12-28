import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Node as PMNode } from "@tiptap/pm/model";
import { citationQuotesAt, citationTitle, isCitationTarget } from "@markbase/shared/docs/citations";
import { hiddenSourcePlugin } from "./hidden-source";

// Citations, `[GPU machines](infra/gpus.md): "eval host: H200"`, drawn for
// people: the source as a small link, the quote hidden and kept as its
// tooltip. Agent memory cites every line this way, and a page of raw quotes is
// hard to read.
//
// Like `[[wiki links]]`, nothing in the model changes: the link and the quote
// stay plain markdown, so the document round-trips byte for byte and an agent
// editing it by quoting still finds the words. The quote stays hidden wherever
// the caret is (hidden-source.ts). It is a copy of words in another document,
// so it is changed there: clicking the source opens that document at the
// passage, with the caret on it (DocEditor's link click asks for that).

/** One citation in the document: where its link and its quotes are, and what it says. */
export interface CitationHit {
  linkFrom: number;
  linkTo: number;
  quoteTo: number;
  href: string;
  quotes: string[];
}

const citationKey = new PluginKey<CitationHit[]>("citationChip");

/**
 * Every citation in a document. A textblock is read as one string where each
 * inline leaf (a mention, a hard break) takes one character, so an offset in
 * the string plus the block's start is a document position.
 */
export function findCitations(doc: PMNode): CitationHit[] {
  const out: CitationHit[] = [];
  doc.descendants((block, blockPos) => {
    if (!block.isTextblock) return true;
    const start = blockPos + 1;
    let text = "";
    // Runs of one link: where each starts and ends in `text`, and its target.
    const links: { from: number; to: number; href: string }[] = [];
    block.forEach((child) => {
      const href = child.marks.find((m) => m.type.name === "link")?.attrs.href;
      const from = text.length;
      text += child.isText ? child.text! : "\uFFFC";
      if (typeof href !== "string") return;
      const last = links[links.length - 1];
      if (last && last.to === from && last.href === href) last.to = text.length;
      else links.push({ from, to: text.length, href });
    });
    for (const link of links) {
      if (!isCitationTarget(link.href)) continue;
      const found = citationQuotesAt(text.slice(link.to));
      if (!found) continue;
      out.push({ linkFrom: start + link.from, linkTo: start + link.to, quoteTo: start + link.to + found.length, href: link.href, quotes: found.quotes });
    }
    return false;
  });
  return out;
}

/** The citations the plugin found; none in an editor without it. */
const citationsIn = (state: EditorState): CitationHit[] => citationKey.getState(state) ?? [];

/** The citation whose link is at `pos`, if any. */
export function citationAt(state: EditorState, pos: number): CitationHit | null {
  return citationsIn(state).find((c) => pos >= c.linkFrom && pos < c.linkTo) ?? null;
}

/** The source of each citation, with its quote as the tooltip, and the quote hidden. */
export function citationDecorations(state: EditorState): DecorationSet {
  return DecorationSet.create(
    state.doc,
    citationsIn(state).flatMap((c) => [
      Decoration.inline(c.linkFrom, c.linkTo, {
        class: "citation-chip",
        title: `${citationTitle(c.quotes)}\nClick to open it in ${state.doc.textBetween(c.linkFrom, c.linkTo)}`,
      }),
      Decoration.inline(c.linkTo, c.quoteTo, { class: "citation-quote" }),
    ]),
  );
}

export const CitationChip = Extension.create({
  name: "citationChip",
  // Before the editor's own Backspace.
  priority: 1000,
  addProseMirrorPlugins() {
    return [
      new Plugin<CitationHit[]>({
        key: citationKey,
        state: {
          init: (_config, state) => findCitations(state.doc),
          apply: (tr, prev) => (tr.docChanged ? findCitations(tr.doc) : prev),
        },
        props: { decorations: citationDecorations },
      }),
      hiddenSourcePlugin((state) => citationsIn(state).map((c) => ({ from: c.linkFrom, hidden: c.linkTo, to: c.quoteTo }))),
    ];
  },
});
