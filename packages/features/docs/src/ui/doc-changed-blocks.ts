import { Extension, type Editor } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

// The blocks of the document that changed since it was last checked, marked
// in the text itself: a ProseMirror decoration on each top-level block the
// timeline names (changed_blocks, counted without the front matter node),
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
            let index = 0;
            state.doc.forEach((node, pos) => {
              if (node.type.name === "frontmatter") return;
              if (wanted.has(index)) decos.push(Decoration.node(pos, pos + node.nodeSize, { class: "doc-changed" }));
              index++;
            });
            return DecorationSet.create(state.doc, decos);
          },
        },
      }),
    ];
  },
});

/** Mark these top-level blocks (indexes as the timeline counts them) as changed; an empty list clears. */
export function setChangedBlocks(editor: Editor, blocks: readonly number[]): void {
  editor.view.dispatch(editor.state.tr.setMeta(changedKey, [...blocks]));
}
