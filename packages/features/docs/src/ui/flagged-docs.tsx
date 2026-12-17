"use client";

import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { FLAG_KINDS, FLAG_LABELS, type FlagKind, type FlaggedDoc } from "@markbase/shared/docs";
import { intentFromClick, type OpenIntent } from "@markbase/shared/docs/workspace-tabs";
import { cn } from "@markbase/ui/utils";
import { FlagMarks } from "./flag-marks";
import { useIsActiveDoc } from "./active-doc";

// "Needs a look", at the top of the documents sidebar: the documents Markbase
// flagged, the worst first, so what needs a person is above everything that
// does not. It shows conflicts and outdated documents; unchecked ones are
// one chip away, because a vault agents write in has many of them and a list
// of most of the vault is not a list of what needs a look.

/** The chips: what the list is narrowed to. */
type Filter = "attention" | FlagKind;

const CHIP_LABELS: Record<FlagKind, string> = { conflict: "Conflicts", outdated: "Outdated", unchecked: "Unchecked" };

/** The documents a filter shows. "attention" is everything but the merely unchecked. */
export function docsFor(docs: readonly FlaggedDoc[], filter: Filter): FlaggedDoc[] {
  if (filter === "attention") return docs.filter((d) => d.kinds.some((k) => k !== "unchecked"));
  return docs.filter((d) => d.kinds.includes(filter));
}

function Row({ doc, onOpenDoc }: { doc: FlaggedDoc; onOpenDoc: (docId: string, title: string, intent: OpenIntent) => void }) {
  const active = useIsActiveDoc(doc.docId);
  const title = doc.title || "Untitled";
  return (
    <li className={cn(active ? "bg-[#e5ff6e]/35 dark:bg-[#e5ff6e]/15" : "hover:bg-muted")} aria-current={active ? "page" : undefined}>
      <button
        type="button"
        onClick={(e) => onOpenDoc(doc.docId, title, intentFromClick(e))}
        // Middle-click opens a new tab. It never fires `click`, and its default
        // on mousedown is autoscroll: hence both.
        onMouseDown={(e) => {
          if (e.button === 1) e.preventDefault();
        }}
        onAuxClick={(e) => {
          if (e.button !== 1) return;
          e.preventDefault();
          onOpenDoc(doc.docId, title, "new");
        }}
        className="flex w-full min-w-0 items-center gap-2 py-1.5 pr-2 pl-3 text-left"
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-foreground">{title}</span>
          <span className="block truncate text-[11px] text-muted-foreground">{doc.kinds.map((k) => FLAG_LABELS[k]).join(", ")}</span>
        </span>
        <FlagMarks kinds={doc.kinds} />
      </button>
    </li>
  );
}

export function FlaggedDocs({
  docs,
  onOpenDoc,
}: {
  /** The vault's flagged documents, the worst first. None: the section is not drawn. */
  docs: readonly FlaggedDoc[];
  onOpenDoc: (docId: string, title: string, intent: OpenIntent) => void;
}) {
  const [open, setOpen] = useState(true);
  const [filter, setFilter] = useState<Filter>("attention");
  if (docs.length === 0) return null;
  const shown = docsFor(docs, filter);
  const count = (kind: FlagKind) => docsFor(docs, kind).length;
  return (
    <section className="shrink-0 border-b pb-2" aria-label="Needs a look" data-testid="flagged-docs">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center gap-1.5 px-2 py-1.5 text-[11px] font-bold uppercase tracking-wider text-muted-foreground hover:text-foreground"
      >
        <ChevronRight className={cn("size-3.5 transition-transform", open && "rotate-90")} />
        <span className="flex-1 text-left">Needs a look</span>
        <span>{docsFor(docs, "attention").length}</span>
      </button>
      {open && (
        <>
          <div className="flex flex-wrap gap-1 px-2 pb-1.5" role="group" aria-label="Show only">
            {FLAG_KINDS.filter((kind) => count(kind) > 0).map((kind) => (
              <button
                key={kind}
                type="button"
                aria-pressed={filter === kind}
                onClick={() => setFilter((f) => (f === kind ? "attention" : kind))}
                className={cn(
                  "inline-flex h-6 items-center gap-1 rounded-full border px-2 text-[11.5px] font-semibold",
                  filter === kind ? "border-foreground bg-foreground text-background" : "text-muted-foreground hover:border-foreground hover:text-foreground"
                )}
              >
                {CHIP_LABELS[kind]} {count(kind)}
              </button>
            ))}
          </div>
          {shown.length === 0 ? (
            <p className="px-3 py-1 text-xs text-muted-foreground">Nothing conflicts or is outdated.</p>
          ) : (
            // Its own scroll: a long list would otherwise push the page past the window.
            <ul className="max-h-[40vh] overflow-y-auto">
              {shown.map((doc) => (
                <Row key={doc.docId} doc={doc} onOpenDoc={onOpenDoc} />
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
