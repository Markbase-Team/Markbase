import { Extension, type Editor } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { resolveQuoteToRange, type DocJSON } from "@markbase/shared/docs";

// One passage kept marked for as long as it is looked at: the side of a flag
// in this document, while the other side is drawn beside it. Unlike a quote
// jump's flash it stays, and it is found again after every change, so it holds
// through edits and through the document arriving after the mark was asked for.

const passageKey = new PluginKey<DecorationSet>("flagPassage");

type PassageRange = { from: number; to: number } | null;

export const PassageHighlight = Extension.create({
  name: "flagPassage",
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: passageKey,
        state: {
          init: () => DecorationSet.empty,
          apply(tr, old) {
            const range = tr.getMeta(passageKey) as PassageRange | undefined;
            if (range === undefined) return old.map(tr.mapping, tr.doc);
            return range ? DecorationSet.create(tr.doc, [Decoration.inline(range.from, range.to, { class: "flag-passage" })]) : DecorationSet.empty;
          },
        },
        props: {
          decorations: (state) => passageKey.getState(state),
        },
      }),
    ];
  },
});

/** Mark `quote` where it is in the editor now, or mark nothing (null, or not there). */
export function markPassage(editor: Editor, quote: string | null): void {
  const range = quote ? resolveQuoteToRange(editor.getJSON() as DocJSON, quote) : null;
  editor.view.dispatch(editor.state.tr.setMeta(passageKey, range ? { from: range.from, to: range.to } : null));
}
