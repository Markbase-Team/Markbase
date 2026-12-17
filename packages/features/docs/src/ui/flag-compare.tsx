"use client";

import { useEffect, useRef, useState } from "react";
import { ExternalLink, X } from "lucide-react";
import { FLAG_LABELS, splitFrontmatter, type FlagView } from "@markbase/shared/docs";
import { Markdown } from "@markbase/ui/markdown";
import { cn } from "@markbase/ui/utils";
import { useDocFetch } from "./doc-client";
import { markPassage, sidesOf } from "./flag-compare-text";

// Side by side: while the Flags panel is open, the other document a flag
// names is drawn beside this one, read-only, at the passage that disagrees.
// The document on the left stays the editor; this is the one to compare with.

interface OtherDoc {
  title: string;
  path: string | null;
  content: string;
}

/** What the other passage is to this document, said above it. */
const ROLE_LABEL = { side: "Says otherwise", outdated: "Still says the old thing", cause: "What replaced it", subject: "" } as const;

/** The other document, read once: the pane is drawn afresh for each document (see its key). */
function useOtherDoc(id: string): { doc: OtherDoc | null; failed: boolean } {
  const docFetch = useDocFetch();
  const [state, setState] = useState<{ doc: OtherDoc | null; failed: boolean }>({ doc: null, failed: false });
  useEffect(() => {
    let live = true;
    void (async () => {
      let doc: OtherDoc | null = null;
      try {
        const res = await docFetch(`/api/v1/docs/${id}`);
        if (res.ok) {
          const body = (await res.json()) as { doc?: { title?: string; path?: string | null; content?: string } };
          if (body.doc) doc = { title: body.doc.title ?? "", path: body.doc.path ?? null, content: body.doc.content ?? "" };
        }
      } catch {
        // Offline: said below, like a refusal.
      }
      if (live) setState({ doc, failed: doc === null });
    })();
    return () => {
      live = false;
    };
  }, [docFetch, id]);
  return state;
}

export function FlagCompare({
  flag,
  docId,
  onOpenDoc,
  onClose,
  className,
}: {
  flag: FlagView;
  /** The document on screen: the other side is the one that is not it. */
  docId: string;
  onOpenDoc?: (docId: string, title: string) => void;
  onClose: () => void;
  className?: string;
}) {
  const theirs = sidesOf(flag, docId).theirs;
  if (!theirs?.doc_id || !theirs.quote) return null;
  return <Pane key={`${flag.id}:${theirs.doc_id}`} flag={flag} docId={theirs.doc_id} title={theirs.title} quote={theirs.quote} role={theirs.role} onOpenDoc={onOpenDoc} onClose={onClose} className={className} />;
}

function Pane({
  flag,
  docId,
  title,
  quote,
  role,
  onOpenDoc,
  onClose,
  className,
}: {
  flag: FlagView;
  docId: string;
  title: string;
  quote: string;
  role: keyof typeof ROLE_LABEL;
  onOpenDoc?: (docId: string, title: string) => void;
  onClose: () => void;
  className?: string;
}) {
  const { doc, failed } = useOtherDoc(docId);
  const body = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [found, setFound] = useState<boolean | null>(null);
  const name = doc?.title || title || "Untitled";

  // Once the document is drawn, mark the passage and bring it into view.
  useEffect(() => {
    if (!doc || !body.current) return;
    const mark = markPassage(body.current, quote);
    setFound(mark !== null);
    // Centre it in this pane's own scroll: scrollIntoView would move the page too.
    const scroller = scrollRef.current;
    if (mark && scroller) {
      scroller.scrollTop += mark.getBoundingClientRect().top - scroller.getBoundingClientRect().top - scroller.clientHeight / 2;
    }
  }, [doc, quote]);

  return (
    <section data-testid="flag-compare" aria-label={`Compared with ${name}`} className={cn("flex min-h-0 min-w-0 flex-col border-l", className)}>
      <header className="flex shrink-0 items-start gap-2 border-b px-4 py-2.5">
        <div className="min-w-0 flex-1">
          <div className="text-[11px] font-semibold text-muted-foreground">
            {FLAG_LABELS[flag.kind]}
            {ROLE_LABEL[role] && ` · ${ROLE_LABEL[role]}`}
          </div>
          <div className="truncate text-sm font-semibold">{name}</div>
          {doc?.path && <div className="truncate font-mono text-[11px] text-muted-foreground">{doc.path}</div>}
        </div>
        {onOpenDoc && (
          <button type="button" aria-label={`Open ${name}`} title="Open in a tab" onClick={() => onOpenDoc(docId, name)} className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground">
            <ExternalLink className="size-4" />
          </button>
        )}
        <button type="button" aria-label="Close side by side" onClick={onClose} className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground">
          <X className="size-4" />
        </button>
      </header>
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-4 pt-3 pb-24">
        {found === false && <p className="mb-3 rounded-[9px] bg-muted px-3 py-2 text-xs text-muted-foreground">This passage is not in the document anymore.</p>}
        {doc ? (
          <div ref={body} className="[&_.flag-compare-mark]:rounded-[3px] [&_.flag-compare-mark]:bg-[#e5ff6e] [&_.flag-compare-mark]:text-zinc-900">
            <Markdown content={splitFrontmatter(doc.content).body} className="max-w-none" />
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">{failed ? `Couldn't load ${name}.` : `Loading ${name}…`}</p>
        )}
      </div>
    </section>
  );
}
