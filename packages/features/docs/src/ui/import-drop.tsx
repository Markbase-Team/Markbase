"use client";

import { FileUp } from "lucide-react";
import { useState, type DragEvent, type ReactNode } from "react";

/** Is it files from the computer, and not a document being moved in the tree? */
const hasFiles = (e: DragEvent): boolean => e.dataTransfer.types.includes("Files");

/** The sidebar, as a place to drop files to import. */
export function ImportDrop({ onDrop, children }: { onDrop?: (files: File[]) => void; children: ReactNode }) {
  const [over, setOver] = useState(false);
  return (
    <div
      className="relative flex min-h-0 flex-1 flex-col"
      onDragOver={(e) => {
        if (!onDrop || !hasFiles(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        setOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(e) => {
        setOver(false);
        if (!onDrop || !hasFiles(e)) return;
        e.preventDefault();
        onDrop([...e.dataTransfer.files]);
      }}
    >
      {children}
      {over && (
        <div aria-hidden className="pointer-events-none absolute inset-2 z-20 grid place-items-center rounded-2xl border-2 border-dashed border-foreground/30 bg-background/90 px-4 text-center text-sm">
          <span className="flex flex-col items-center gap-2 font-medium">
            <FileUp className="size-4" />
            Drop a PDF, Word or PowerPoint file to import it
          </span>
        </div>
      )}
    </div>
  );
}
