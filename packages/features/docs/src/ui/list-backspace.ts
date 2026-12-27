import { Extension } from "@tiptap/core";
import { joinBackward } from "@tiptap/pm/commands";
import { TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";

// Backspace at the start of a line in a list item, where TipTap always takes the
// whole item out of the list, and before an image right under a list, where it
// does nothing. Three places mean something else:
//
// - An item that opens with an image, or with an empty line above more content:
//   its bullet goes, and what it holds joins the item above.
// - A later line of an item: it joins the line above it, and the item stays.
// - A line that opens with an image, right under a list: it joins the last item.

const ITEMS = ["listItem", "taskItem"];

/** Puts the line the caret is in, right under a list, at the end of the list's last item. */
function joinListAbove(state: EditorState, dispatch: (tr: Transaction) => void): boolean {
  const { $from } = state.selection;
  const line = $from.parent;
  const from = $from.before();
  const last = state.doc.resolve(from).nodeBefore?.lastChild;
  if (line.firstChild?.type.name !== "image" || !last || !ITEMS.includes(last.type.name)) return false;
  // The end of the last item's content is inside two closings: the item's and the list's.
  const end = from - 2;
  const tr = state.tr.delete(from, $from.after()).insert(end, line);
  dispatch(tr.setSelection(TextSelection.create(tr.doc, end + 1)).scrollIntoView());
  return true;
}

export function listBackspace(state: EditorState, dispatch: (tr: Transaction) => void): boolean {
  const { empty, $from } = state.selection;
  if (!empty || $from.parentOffset > 0 || !$from.parent.isTextblock) return false;
  const depth = $from.depth - 1;
  if (!ITEMS.includes($from.node(depth).type.name)) return joinListAbove(state, dispatch);
  const item = $from.node(depth);
  const line = $from.index(depth);
  if (line > 0) return item.child(line - 1).isTextblock && joinBackward(state, dispatch);

  const opening = $from.parent;
  const emptyLine = opening.childCount === 0 && item.childCount > 1;
  if (!emptyLine && opening.firstChild?.type.name !== "image") return false;
  const above = $from.node(depth - 1).maybeChild($from.index(depth - 1) - 1);
  if (!above) return false;

  const held = emptyLine ? item.content.cut(opening.nodeSize) : item.content;
  // An empty item above is the bullet the content now has.
  const replaces = above.childCount === 1 && above.firstChild!.childCount === 0 && above.type.validContent(held);
  const start = $from.before(depth) - above.nodeSize;
  const joined = above.copy(replaces ? held : above.content.append(held));
  const tr = state.tr.replaceWith(start, $from.after(depth), joined);
  const caret = start + 1 + (replaces ? 0 : above.content.size);
  dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(caret))).scrollIntoView());
  return true;
}

export const ListBackspace = Extension.create({
  name: "listBackspace",
  // Ahead of TipTap's list keys.
  priority: 1000,
  addKeyboardShortcuts() {
    const { editor } = this;
    return {
      // Right after `- ` made a list, Backspace gives the `- ` back.
      Backspace: () => editor.commands.undoInputRule() || listBackspace(editor.state, editor.view.dispatch),
    };
  },
});
