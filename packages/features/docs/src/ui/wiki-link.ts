import { Extension } from "@tiptap/core";
import { intentFromClick, type OpenIntent } from "@markbase/shared/docs/workspace-tabs";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import type { EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Node as PMNode } from "@tiptap/pm/model";

// Wiki-style cross-references: `[[note-name]]` inside a doc (Obsidian syntax).
//
// They stay PLAIN TEXT in the model — so markdown and the CRDT round-trip
// untouched, and an agent writing `[[foo]]` just works. This plugin only
// DECORATES each `[[…]]` as a link and, on click, hands the target name to the
// app (`onNavigate`) to resolve against the vault and open. A plain click follows
// it in the tab you're in; ⌘/Ctrl-click opens a new tab — tabs are workspaces
// (see @markbase/docs/workspace-tabs). To edit a link's text, put the caret in
// it with the keyboard or click just beside it.
//
// The brackets, and the target when there is an alias, are hidden: people read
// a link, not its syntax. They show while the selection touches the link, the
// way a citation shows its quote (citation-chip.ts).
//
// `[[name|alias]]` and `[[name#heading]]` are accepted — the target is the part
// before the first `|` or `#`.

/**
 * Open what a link names in the vault. `quote`, when the link is a citation,
 * is the passage to show once the document is open.
 */
export type OpenWikiLink = (target: string, intent: OpenIntent, quote?: string) => void;

export interface WikiLinkOptions {
  onNavigate: (target: string, intent: OpenIntent) => void;
}

/** `[[target|alias]]`: `textFrom` to `textTo` is the part people read. */
type Hit = { from: number; to: number; textFrom: number; textTo: number; target: string };

const wikiKey = new PluginKey<Hit[]>("wikiLink");
const WIKI_RE = /\[\[([^[\]\n]+?)\]\]/g;

function findWikiLinks(doc: PMNode): Hit[] {
  const out: Hit[] = [];
  doc.descendants((node, pos) => {
    if (!node.isText || !node.text) return true;
    const text = node.text;
    WIKI_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = WIKI_RE.exec(text)) !== null) {
      const target = m[1].split("|")[0].split("#")[0].trim();
      if (!target) continue;
      const from = pos + m.index;
      const to = from + m[0].length;
      const alias = m[1].indexOf("|") + 1;
      const textFrom = from + 2 + (m[1].slice(alias).trim() ? alias : 0);
      out.push({ from, to, textFrom, textTo: to - 2, target });
    }
    return true;
  });
  return out;
}

/** Whether the selection touches a link, which shows its syntax. */
const isOpen = (state: EditorState, h: Hit) => state.selection.from <= h.to && state.selection.to >= h.from;

export const WikiLink = Extension.create<WikiLinkOptions>({
  name: "wikiLink",

  addOptions() {
    return { onNavigate: () => {} };
  },

  addProseMirrorPlugins() {
    // Read the latest callback each click (DocEditor points it at a ref).
    const getNavigate = () => this.options.onNavigate;
    const canEdit = () => this.editor.isEditable;
    return [
      new Plugin<Hit[]>({
        key: wikiKey,
        state: {
          init: (_config, state) => findWikiLinks(state.doc),
          apply: (tr, prev) => (tr.docChanged ? findWikiLinks(tr.doc) : prev),
        },
        props: {
          decorations(state: EditorState) {
            const hits = wikiKey.getState(state);
            if (!hits || hits.length === 0) return DecorationSet.empty;
            return DecorationSet.create(
              state.doc,
              hits.flatMap((h) => {
                const link = Decoration.inline(h.from, h.to, {
                  class: "wikilink",
                  title: "Click to open · ⌘/Ctrl+click for a new tab",
                });
                if (canEdit() && isOpen(state, h)) return [link];
                return [
                  link,
                  Decoration.inline(h.from, h.textFrom, { class: "wikilink-syntax" }),
                  Decoration.inline(h.textTo, h.to, { class: "wikilink-syntax" }),
                ];
              })
            );
          },
          handleClick(view, pos, event) {
            const hit = wikiKey.getState(view.state)?.find((h) => pos >= h.from && pos < h.to);
            if (!hit) return false;
            // Past the end of a line that ends in a link, the click lands
            // before the hidden brackets, where typing would change the target.
            if (pos >= hit.textTo && event.target instanceof Element && !event.target.closest(".wikilink")) {
              view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, hit.to)));
              return true;
            }
            event.preventDefault();
            getNavigate()(hit.target, intentFromClick(event));
            return true;
          },
        },
      }),
    ];
  },
});
