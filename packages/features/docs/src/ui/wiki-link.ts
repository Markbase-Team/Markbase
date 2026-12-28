import { createContext } from "react";
import { Extension } from "@tiptap/core";
import { wikiLinksIn, type WikiLinkHit } from "@markbase/shared/docs/doc-links";
import { intentFromClick, type OpenIntent } from "@markbase/shared/docs/workspace-tabs";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import type { EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Node as PMNode } from "@tiptap/pm/model";
import { beingTyped } from "./doc-agents";

// Wiki-style cross-references: `[[note-name]]` inside a doc (Obsidian syntax).
//
// They stay PLAIN TEXT in the model — so markdown and the CRDT round-trip
// untouched, and an agent writing `[[foo]]` just works. This plugin only draws
// each `[[…]]` as a link and, on click, hands the target name to the app
// (`onNavigate`) to resolve against the vault and open. A plain click follows
// it in the tab you're in; ⌘/Ctrl-click opens a new tab — tabs are workspaces
// (see @markbase/docs/workspace-tabs).
//
// A link to a document that is there reads as the document's title (or as the
// words after `|`), and as it is typed while the caret is on it, the way a
// citation shows its quote. To edit one, put the caret in it with the keyboard
// or click just beside it. A name nothing in the vault has stays in brackets.

/**
 * Open what a link names in the vault. `quote`, when the link is a citation,
 * is the passage to show once the document is open.
 */
export type OpenWikiLink = (target: string, intent: OpenIntent, quote?: string) => void;

/** The title of the document a link names, or null when there is none. */
export type LinkTitle = (target: string) => string | null;

/** The titles of the vault on screen, for the editors in it. */
export const LinkTitles = createContext<LinkTitle>(() => null);

export interface WikiLinkOptions {
  onNavigate: (target: string, intent: OpenIntent) => void;
  titleOf: LinkTitle;
}

type Hit = WikiLinkHit & { from: number; to: number };

const wikiKey = new PluginKey<Hit[]>("wikiLink");
const HINT = "Click to open · ⌘/Ctrl+click for a new tab";

function findWikiLinks(doc: PMNode): Hit[] {
  const out: Hit[] = [];
  doc.descendants((node, pos) => {
    if (!node.isText || node.marks.some((m) => m.type.name === "code")) return true;
    for (const hit of wikiLinksIn(node.text!)) out.push({ ...hit, from: pos + hit.index, to: pos + hit.index + hit.length });
    return true;
  });
  return out;
}

/** The title a link reads as, in place of its source. */
function titleElement(target: string, words: string): HTMLElement {
  const el = document.createElement("span");
  el.className = "wikilink";
  el.dataset.wikiTarget = target;
  el.title = HINT;
  el.textContent = words;
  return el;
}

const titleUnder = (event: Event) => (event.target instanceof Element ? event.target.closest<HTMLElement>("[data-wiki-target]") : null);

export const WikiLink = Extension.create<WikiLinkOptions>({
  name: "wikiLink",

  addOptions() {
    return { onNavigate: () => {}, titleOf: () => null };
  },

  addProseMirrorPlugins() {
    // Read the latest callbacks each time (DocEditor points them at refs).
    const getOptions = () => this.options;
    /** Whether a link is drawn as its title now, its source hidden. */
    const isTitle = (state: EditorState, h: Hit) =>
      !(state.selection.from <= h.to && state.selection.to >= h.from) && !beingTyped(state, h.from, h.to) && getOptions().titleOf(h.target) !== null;
    // Where the titles were when the mouse went down: the press moves the
    // caret, and a link it lands in shows its source before the click arrives.
    let titlesAtDown = new Set<number>();
    return [
      new Plugin<Hit[]>({
        key: wikiKey,
        state: {
          init: (_config, state) => findWikiLinks(state.doc),
          apply: (tr, prev) => (tr.docChanged ? findWikiLinks(tr.doc) : prev),
        },
        props: {
          decorations(state: EditorState) {
            const hits = wikiKey.getState(state)!;
            const { from, to } = state.selection;
            return DecorationSet.create(
              state.doc,
              hits.flatMap((h) => {
                const title = getOptions().titleOf(h.target);
                const onIt = from <= h.to && to >= h.from;
                // Its title at once would be ahead of the words an agent types before it.
                if (title !== null && beingTyped(state, h.from, h.to))
                  return [
                    Decoration.inline(h.from, h.to, { class: "wikilink" }),
                    Decoration.inline(h.from, h.from + 2, { class: "wikilink-syntax" }),
                    Decoration.inline(h.to - 2, h.to, { class: "wikilink-syntax" }),
                  ];
                if (title === null || onIt) return [Decoration.inline(h.from, h.to, { class: "wikilink", title: HINT })];
                const words = h.label ?? title;
                return [
                  Decoration.widget(h.from, () => titleElement(h.target, words), { key: `${h.target}|${words}`, side: -1 }),
                  Decoration.inline(h.from, h.to, { class: "wikilink-source" }),
                ];
              }),
            );
          },
          handleDOMEvents: {
            // The caret would go to the link, which then shows its source before the click arrives.
            mousedown: (view, event) => {
              titlesAtDown = new Set(wikiKey.getState(view.state)!.filter((h) => isTitle(view.state, h)).map((h) => h.from));
              if (titleUnder(event)) event.preventDefault();
              return false;
            },
            click: (_view, event) => {
              const title = titleUnder(event);
              if (!title) return false;
              titlesAtDown = new Set();
              event.preventDefault();
              getOptions().onNavigate(title.dataset.wikiTarget!, intentFromClick(event));
              return true;
            },
          },
          handleClick(view, pos, event) {
            const hit = wikiKey.getState(view.state)!.find((h) => pos >= h.from && pos < h.to);
            const wasTitle = !!hit && titlesAtDown.has(hit.from);
            titlesAtDown = new Set();
            if (!hit) return false;
            // A click on a title is the title's own (above). This one was beside
            // it: before it, or past the end of a line that ends in it.
            if (wasTitle) {
              if (pos === hit.from && event.clientX <= view.coordsAtPos(pos, -1).left) return false;
              view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, hit.to)));
              return true;
            }
            event.preventDefault();
            getOptions().onNavigate(hit.target, intentFromClick(event));
            return true;
          },
        },
      }),
    ];
  },
});
