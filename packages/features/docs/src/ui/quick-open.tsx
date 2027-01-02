"use client";

import { useMemo, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@markbase/ui/dialog";
import { isComposingKey } from "@markbase/ui/keys";
import { cn } from "@markbase/ui/utils";
import type { LinkableDoc } from "@markbase/shared/docs/doc-links";
import { quickOpen } from "@markbase/shared/docs/quick-open";
import { intentFromClick, type OpenIntent } from "@markbase/shared/docs/workspace-tabs";
import { DocIcon } from "./doc-icon";

/** ⌘P, or Ctrl+P where there is no ⌘. On a Mac Ctrl+P moves the caret up a line, and stays that. */
export function isQuickOpenKey(e: KeyboardEvent): boolean {
  if (e.altKey || e.shiftKey || e.key.toLowerCase() !== "p") return false;
  return e.metaKey || (e.ctrlKey && !/^Mac/.test(navigator.platform));
}

const folderOf = (path: string | null) => path?.split("/").slice(0, -1).join(" / ") ?? "";
const rowId = (docId: string) => `quick-open-${docId}`;

type OpenDoc = (docId: string, title: string, intent: OpenIntent) => void;

/**
 * Go to a file by typing a few letters of its name (⌘P). The arrows choose,
 * Enter opens it in the tab you are in, ⌘Enter in a new one.
 */
export function QuickOpen({
  open,
  onOpenChange,
  docs,
  recent,
  onOpenDoc,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The focused vault's documents; null until they have been read. */
  docs: readonly LinkableDoc[] | null;
  /** Documents opened lately, newest first. */
  recent: readonly string[];
  onOpenDoc: OpenDoc;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="top-[12vh] max-h-[min(28rem,76dvh)] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-xl">
        <DialogTitle className="sr-only">Go to file</DialogTitle>
        <DialogDescription className="sr-only">Type part of a file&rsquo;s name, then press Enter to open it.</DialogDescription>
        <FileList
          docs={docs}
          recent={recent}
          onOpenDoc={(id, title, intent) => {
            onOpenChange(false);
            onOpenDoc(id, title, intent);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

/** What is typed and chosen. Mounted with the window, so each time starts empty. */
function FileList({ docs, recent, onOpenDoc }: { docs: readonly LinkableDoc[] | null; recent: readonly string[]; onOpenDoc: OpenDoc }) {
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState(0);
  const found = useMemo(() => quickOpen(docs ?? [], query, recent), [docs, query, recent]);
  // The list can get shorter under the choice, when a file is deleted elsewhere.
  const at = Math.min(chosen, found.length - 1);

  const choose = (e: { metaKey: boolean; ctrlKey: boolean; button: number }, doc: LinkableDoc) =>
    onOpenDoc(doc.id, doc.title || "Untitled", intentFromClick(e));

  function onKeyDown(e: React.KeyboardEvent) {
    if (isComposingKey(e) || found.length === 0) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = (at + (e.key === "ArrowDown" ? 1 : -1) + found.length) % found.length;
      setChosen(next);
      document.getElementById(rowId(found[next].id))?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter") {
      e.preventDefault();
      choose({ metaKey: e.metaKey, ctrlKey: e.ctrlKey, button: 0 }, found[at]);
    }
  }

  return (
    <>
      <input
        type="text"
        role="combobox"
        aria-label="Go to file"
        aria-expanded={found.length > 0}
        aria-controls="quick-open-files"
        aria-activedescendant={found[at] && rowId(found[at].id)}
        autoComplete="off"
        spellCheck={false}
        placeholder="Go to file…"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setChosen(0);
        }}
        onKeyDown={onKeyDown}
        className="w-full shrink-0 border-b bg-transparent px-4 py-3 text-base outline-none placeholder:text-muted-foreground md:text-sm"
      />
      {found.length === 0 ? (
        <p className="px-4 py-3 text-sm text-muted-foreground">
          {docs === null ? "Loading…" : query.trim() ? `No file called “${query.trim()}”.` : "No files in this vault yet."}
        </p>
      ) : (
        <ul id="quick-open-files" role="listbox" aria-label="Files" className="quiet-scrollbar min-h-0 flex-1 overflow-y-auto p-1">
          {found.map((doc, i) => (
            <li
              key={doc.id}
              id={rowId(doc.id)}
              role="option"
              aria-selected={i === at}
              // The typing stays where it is.
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => choose(e, doc)}
              onAuxClick={(e) => {
                if (e.button === 1) choose(e, doc);
              }}
              className={cn("flex cursor-default items-center gap-2 rounded-md px-3 py-1.5", i === at ? "bg-selected" : "hover:bg-muted")}
            >
              <DocIcon path={doc.path} className="size-4" />
              <span className="max-w-[70%] shrink-0 truncate">{doc.title || "Untitled"}</span>
              <span className="min-w-0 flex-1 truncate text-right text-xs text-muted-foreground">{folderOf(doc.path)}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
