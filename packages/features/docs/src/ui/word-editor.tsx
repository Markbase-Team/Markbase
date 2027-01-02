"use client";

import "@docx-editor.dev/core/styles/editor.css";
import { packagedFonts } from "@docx-editor.dev/fonts";
import { DocxEditor, useFonts, type DocxEditorRef } from "@docx-editor.dev/react";
import { useRef } from "react";
import type { FileEditorProps } from "./office-doc";

// A Word document in DOCX Editor's free part (Apache-2.0). Its paid parts
// (suggesting changes, comments, several people at once) are not in it.
//
// Its fonts come with it. It offers Google's too, which would tell Google the
// names of the fonts in a person's document.

/** Without what its File menu has for opening another file over this one, and for saving to a download. */
const MENU = {
  // A list and not a fragment, which it would add after its own menus.
  children: [
    <DocxEditor.Menu.File key="file" preset={false}>
      <DocxEditor.Menu.PageSetup />
      <DocxEditor.Menu.Print />
    </DocxEditor.Menu.File>,
    <DocxEditor.Menu.Review key="review" hidden />,
    <DocxEditor.Menu.Help key="help" hidden />,
  ],
};

export default function WordEditor({ bytes, name, editable, onOpen, onChange }: FileEditorProps) {
  const ref = useRef<DocxEditorRef>(null);
  const fonts = useFonts(packagedFonts());
  const ready = () => {
    const editor = ref.current;
    const at = editor?.getDocumentHandle();
    if (!editor || !at || editor.snapshot().openFailure) return;
    onOpen(
      {
        revision: () => editor.getDocumentHandle()?.revision ?? at.revision,
        bytes: async () => {
          const written = await editor.save();
          return written && new Uint8Array(written);
        },
      },
      false
    );
  };
  return (
    // Without its line with the file's name, which stands on the tab. It has no setting for that.
    <div className="flex min-h-0 flex-1 flex-col [&_.docx-editor>div:first-child>div:first-child>div>span]:hidden">
      <DocxEditor
        ref={ref}
        document={bytes}
        title={name}
        fonts={fonts}
        mode={editable ? "edit" : "view"}
        colorMode="light"
        menu={MENU}
        onReady={ready}
        onChange={onChange}
      />
    </div>
  );
}
