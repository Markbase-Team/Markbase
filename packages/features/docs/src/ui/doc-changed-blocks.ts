import { Extension, type Editor } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { forEachChangeUnit } from "@markbase/shared/docs";

// The parts of the document that changed since it was last checked, marked
// in the text itself: a ProseMirror decoration on each change unit the
// timeline names (changed_blocks: a top-level block, or one item of a
// top-level list, counted the same way on both sides by forEachChangeUnit),
// never anything written into the document.

const changedKey = new PluginKey<number[]>("docChangedBlocks");

export const DocChangedBlocks = Extension.create({
  name: "docChangedBlocks",
  addProseMirrorPlugins() {
    return [
      new Plugin<number[]>({
        key: changedKey,
        state: {
          init: () => [],
          apply(tr: Transaction, prev: number[]): number[] {
            const meta = tr.getMeta(changedKey) as number[] | undefined;
            return meta ?? prev;
          },
        },
        props: {
          decorations(state: EditorState) {
            const blocks = changedKey.getState(state);
            if (!blocks || blocks.length === 0) return DecorationSet.empty;
            const wanted = new Set(blocks);
            const decos: Decoration[] = [];
            forEachChangeUnit(state.doc, (unit, index) => {
              if (wanted.has(index)) decos.push(Decoration.node(unit.pos, unit.pos + unit.node.nodeSize, { class: "doc-changed" }));
            });
            return DecorationSet.create(state.doc, decos);
          },
        },
      }),
    ];
  },
});

/** Mark these change units (indexes as the timeline counts them) as changed; an empty list clears. */
export function setChangedBlocks(editor: Editor, blocks: readonly number[]): void {
  editor.view.dispatch(editor.state.tr.setMeta(changedKey, [...blocks]));
}
