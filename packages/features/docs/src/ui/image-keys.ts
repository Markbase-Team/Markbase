import { Extension } from "@tiptap/core";
import { NodeSelection, Plugin, PluginKey } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";

// Backspace after an image, or Delete before one, selects it; the next press
// deletes it. An image is a single character to the editor, so one Backspace too
// many while clearing the bullet or line under it took the image too.

function selectImageFirst(view: EditorView, event: KeyboardEvent): boolean {
  if (event.key !== "Backspace" && event.key !== "Delete") return false;
  const { selection, doc, tr } = view.state;
  if (selection instanceof NodeSelection) {
    // A key held down stops here: deleting the image takes a press of its own.
    return event.repeat && selection.node.type.name === "image";
  }
  if (!selection.empty) return false;
  const { $from } = selection;
  const image = event.key === "Backspace" ? $from.nodeBefore : $from.nodeAfter;
  if (image?.type.name !== "image") return false;
  const at = event.key === "Backspace" ? $from.pos - 1 : $from.pos;
  view.dispatch(tr.setSelection(NodeSelection.create(doc, at)).scrollIntoView());
  return true;
}

export const ImageKeys = Extension.create({
  name: "imageKeys",
  // Ahead of the list and paragraph keys.
  priority: 1000,
  addProseMirrorPlugins() {
    return [new Plugin({ key: new PluginKey("imageKeys"), props: { handleKeyDown: selectImageFirst } })];
  },
});
