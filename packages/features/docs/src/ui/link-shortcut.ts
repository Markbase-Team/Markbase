import { Extension, getMarkRange, type Editor } from "@tiptap/core";
import { Selection } from "@tiptap/pm/state";
import { addressesIn } from "@markbase/shared/docs/markdown-rules";

// ⌘K (Ctrl+K elsewhere): link what is selected, or the word or link the cursor
// is in. The address is typed in the selection toolbar, which DocEditor owns.

export interface LinkShortcutOptions {
  /** Ask for the address. What to link is selected by now. */
  onOpen: () => void;
}

/** The word the cursor is in or beside. Chinese and Japanese have no spaces to find one by, so the browser says. */
function wordAtCursor(editor: Editor): { from: number; to: number } | null {
  const { $from } = editor.state.selection;
  const text = $from.parent.textBetween(0, $from.parent.content.size, undefined, "\ufffc");
  for (const { segment, index, isWordLike } of new Intl.Segmenter(undefined, { granularity: "word" }).segment(text)) {
    if (isWordLike && index <= $from.parentOffset && $from.parentOffset <= index + segment.length) {
      return { from: $from.start() + index, to: $from.start() + index + segment.length };
    }
  }
  return null;
}

export const LinkShortcut = Extension.create<LinkShortcutOptions>({
  name: "linkShortcut",
  addOptions() {
    return { onOpen: () => {} };
  },
  addKeyboardShortcuts() {
    return {
      "Mod-k": () => {
        const { editor } = this;
        const { selection, schema } = editor.state;
        // Code has no links in it. The key is still ours: in some browsers it leaves the page for a search.
        if (!editor.isEditable || !selection.$from.parent.type.allowsMarkType(schema.marks.link)) return true;
        if (selection.empty) {
          const range = getMarkRange(selection.$from, schema.marks.link) ?? wordAtCursor(editor);
          if (range) editor.commands.setTextSelection(range);
        }
        this.options.onOpen();
        return true;
      },
    };
  },
});

/** Link the selection to what was typed in the box; nothing typed takes the link off. The cursor ends after it. */
export function applyLink(editor: Editor, value: string): void {
  const typed = value.trim();
  // `www.example.com` alone would be a document of that name in the vault.
  const address = addressesIn(typed).find((a) => a.from === 0 && a.to === typed.length);
  const href = address?.url ?? typed;
  const chain = editor.chain().focus();
  if (!href) {
    chain.extendMarkRange("link").unsetLink().run();
    return;
  }
  // Nothing selected, and no word to take: the address is its own text.
  if (editor.state.selection.empty && !editor.isActive("link")) {
    chain.insertContent({ type: "text", text: typed, marks: [{ type: "link", attrs: { href } }] });
  } else {
    chain.extendMarkRange("link").setLink({ href });
  }
  chain
    .command(({ tr }) => {
      tr.setSelection(Selection.near(tr.selection.$to, -1)).removeStoredMark(editor.schema.marks.link);
      return true;
    })
    .run();
}
