import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import type { EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Node as PMNode } from "@tiptap/pm/model";
import { citationQuotesAt, citationTitle, isCitationTarget } from "@markbase/shared/docs/citations";

// Citations, `[GPU machines](infra/gpus.md): "eval host: H200"`, drawn for
// people: the link as a small chip, the quote hidden and kept as the chip's
// tooltip. Agent memory cites every line this way, and a page of raw quotes is
// hard to read.
//
// Like `[[wiki links]]`, nothing in the model changes: the link and the quote
// stay plain markdown, so the document round-trips byte for byte and an agent
// editing it by quoting still finds the words. While the caret is on a
// citation its quote shows again, the way a mermaid block shows its source, so
// it can be read and edited where it is. Clicking the chip opens the source
// document at the quoted passage (DocEditor's link click asks for that).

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

/** Whether the selection touches a citation, which shows its quote. */
const isOpen = (state: EditorState, c: CitationHit) => state.selection.from <= c.quoteTo && state.selection.to >= c.linkFrom;

/** The chip for each citation, and its quote hidden unless the selection touches the citation. */
export function citationDecorations(state: EditorState): DecorationSet {
  const hits = citationsIn(state);
  if (hits.length === 0) return DecorationSet.empty;
  const decorations: Decoration[] = [];
  for (const c of hits) {
    const editing = isOpen(state, c);
    decorations.push(Decoration.inline(c.linkFrom, c.linkTo, { class: editing ? "citation-chip citation-open" : "citation-chip", title: citationTitle(c.quotes) }));
    if (!editing) decorations.push(Decoration.inline(c.linkTo, c.quoteTo, { class: "citation-quote" }));
  }
  return DecorationSet.create(state.doc, decorations);
}

export const CitationChip = Extension.create({
  name: "citationChip",
  addProseMirrorPlugins() {
    // A hidden quote takes no room, so a click past the end of its line lands
    // between the chip and the quote, where typing would split the citation.
    // Such a click goes to the end of the quote instead. Which quotes were
    // hidden is read at mousedown, before the click moves the selection.
    let hiddenAtDown = new Set<number>();
    return [
      new Plugin<CitationHit[]>({
        key: citationKey,
        state: {
          init: (_config, state) => findCitations(state.doc),
          apply: (tr, prev) => (tr.docChanged ? findCitations(tr.doc) : prev),
        },
        props: {
          decorations: citationDecorations,
          handleDOMEvents: {
            mousedown: (view) => {
              hiddenAtDown = new Set(citationsIn(view.state).filter((c) => !isOpen(view.state, c)).map((c) => c.linkTo));
              return false;
            },
          },
          handleClick: (view, pos) => {
            const hidden = hiddenAtDown;
            hiddenAtDown = new Set();
            const hit = citationsIn(view.state).find((c) => hidden.has(c.linkTo) && pos >= c.linkTo && pos <= c.quoteTo);
            if (!hit) return false;
            view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, hit.quoteTo)));
            return true;
          },
        },
      }),
    ];
  },
});
