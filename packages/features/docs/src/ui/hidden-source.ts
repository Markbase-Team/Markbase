import { Plugin, TextSelection } from "@tiptap/pm/state";
import type { EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

// Text that is in the document and not on the page: the quote behind a
// citation's source, and the `[[name]]` behind a document's title. It stays
// hidden wherever the caret goes, since a page that changes as a person moves
// through it looks as if it were rewriting itself. So the caret never stops in
// it, where typing would split it unseen, and what is shown and what is hidden
// behind it are deleted together.

export interface HiddenSource {
  /** Where the link starts. */
  from: number;
  /** Where its hidden text starts: after a citation's words, or at `from` when nothing of the link is on the page. */
  hidden: number;
  /** Where its hidden text ends. */
  to: number;
}

/** Whether a position is one a person cannot see they are at: in the hidden text, or between it and the words before it. */
const isInside = (s: HiddenSource, pos: number) => pos < s.to && (s.hidden > s.from ? pos >= s.hidden : pos > s.from);

/** Where a caret at `pos` belongs: past the hidden text, or before it when it came from there. */
function caretAt(sources: readonly HiddenSource[], pos: number, cameFrom: number | null): number {
  const s = sources.find((x) => isInside(x, pos));
  if (!s) return pos;
  if (cameFrom !== s.to) return s.to;
  return s.hidden > s.from ? s.hidden - 1 : s.from;
}

/** Where the two ends of a selection belong, so that a link selected whole has its hidden text with it, and one beside the selection keeps its own. */
function rangeAt(sources: readonly HiddenSource[], from: number, to: number): { from: number; to: number } {
  const start = sources.find((s) => isInside(s, from));
  const end = sources.find((s) => isInside(s, to));
  return {
    from: start ? (start.hidden > start.from ? start.to : start.from) : from,
    to: !end ? to : from <= end.from || end.hidden === end.from ? end.to : end.hidden,
  };
}

/** After the hidden text: a place for the caret that the browser does not take for the end of the words before it. */
function endElement(): HTMLElement {
  const el = document.createElement("span");
  el.className = "hidden-source-end";
  // Real text: drawn by the stylesheet instead, it broke typing Chinese after it.
  el.textContent = "\u200b";
  return el;
}

/** Keeps the caret out of the hidden text `sourcesOf` finds, and deletes it with its link. */
export function hiddenSourcePlugin(sourcesOf: (state: EditorState) => readonly HiddenSource[]): Plugin {
  return new Plugin({
    appendTransaction(transactions, old, state) {
      const changed = transactions.some((tr) => tr.docChanged);
      if (!changed && !transactions.some((tr) => tr.selectionSet)) return null;
      const tr = state.tr;
      if (changed) {
        const map = (pos: number, side: number) => transactions.reduce((at, t) => t.mapping.map(at, side), pos);
        for (const s of sourcesOf(old)) {
          if (s.hidden === s.from || map(s.hidden, -1) > map(s.from, 1)) continue;
          // Its words are gone. The content set anew leaves nothing between these.
          const from = tr.mapping.map(map(s.hidden, 1));
          const to = tr.mapping.map(map(s.to, -1));
          if (to > from) tr.delete(from, to);
        }
      }
      if (tr.docChanged) return tr;
      const { selection } = state;
      if (selection instanceof TextSelection) {
        const sources = sourcesOf(state);
        const { from, to, empty, anchor, head } = selection;
        if (empty) {
          const moved = !changed && old.selection.empty && !transactions.some((t) => t.getMeta("pointer"));
          const at = caretAt(sources, head, moved ? old.selection.head : null);
          if (at !== head) tr.setSelection(TextSelection.create(tr.doc, at));
        } else {
          const range = rangeAt(sources, from, to);
          if (range.from >= range.to) tr.setSelection(TextSelection.create(tr.doc, range.from));
          else if (range.from !== from || range.to !== to)
            tr.setSelection(anchor < head ? TextSelection.create(tr.doc, range.from, range.to) : TextSelection.create(tr.doc, range.to, range.from));
        }
      }
      return tr.selectionSet ? tr : null;
    },
    props: {
      decorations: (state) => DecorationSet.create(state.doc, sourcesOf(state).map((s) => Decoration.widget(s.to, endElement, { key: "hidden-source-end", side: -1 }))),
      handleKeyDown(view, event) {
        const { selection } = view.state;
        // An arrow over a title is one step. Left to the browser, extending a selection over it lost where the selection began.
        const right = event.key === "ArrowRight";
        if ((right || event.key === "ArrowLeft") && !event.metaKey && !event.ctrlKey && !event.altKey) {
          if (!(selection instanceof TextSelection) || (!selection.empty && !event.shiftKey)) return false;
          const over = sourcesOf(view.state).find((x) => x.hidden === x.from && selection.head === (right ? x.from : x.to));
          if (!over) return false;
          const head = right ? over.to : over.from;
          view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, event.shiftKey ? selection.anchor : head, head)).scrollIntoView());
          return true;
        }
        // Backspace after a link, or Delete before a title: the browser would take one character of what is hidden.
        if (!view.editable || !selection.empty || event.metaKey) return false;
        const back = event.key === "Backspace";
        if (!back && event.key !== "Delete") return false;
        const s = sourcesOf(view.state).find((x) => (back ? x.to === selection.head : x.hidden === x.from && x.from === selection.head));
        if (!s) return false;
        view.dispatch(view.state.tr.delete(s.from, s.to).scrollIntoView());
        return true;
      },
    },
  });
}
