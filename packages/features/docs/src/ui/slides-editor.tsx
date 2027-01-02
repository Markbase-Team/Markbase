"use client";

import "@pptx-editor.dev/react/styles.css";
import { PptxEditor, type PptxEditorInstance } from "@pptx-editor.dev/react";
import { useRef } from "react";
import type { FileEditorProps } from "./office-doc";

// A PowerPoint deck in PPTX Editor's free part (Apache-2.0). A chart is kept in
// the file and shown as an empty box: drawing one is in
// the paid part, so none can be put in here either.

const TOOLBAR = { children: <PptxEditor.Toolbar.Slot slotId="insert.chart" hidden /> };

export default function SlidesEditor({ bytes, editable, onOpen, onChange }: FileEditorProps) {
  const open = useRef(false);
  const changed = (editor: PptxEditorInstance) => {
    if (open.current) return onChange();
    // Slides open one after another, and the first can be changed before the last is there.
    const { status, isOpening, pendingSlides, canUndo } = editor.snapshot();
    if (status !== "ready" || isOpening || pendingSlides) return;
    open.current = true;
    onOpen({ revision: () => editor.snapshot().revision, bytes: async () => editor.save() }, canUndo);
  };
  return <PptxEditor toolbar={TOOLBAR} document={bytes} mode={editable ? "edit" : "view"} colorMode="light" onReady={changed} onChange={changed} />;
}
