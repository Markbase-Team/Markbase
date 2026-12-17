"use client";

import { FLAG_LABELS, flagRank, type FlagEvidenceView, type FlagKind, type FlagView, type Timeline } from "@markbase/shared/docs";
import { Bot, Columns2 } from "lucide-react";
import { Button } from "@markbase/ui/button";
import { cn } from "@markbase/ui/utils";
import { whenText } from "./doc-timeline";
import { sidesOf } from "./flag-compare-text";

// The Flags panel: what Markbase flagged on this document, the worst first,
// each with what it stands on and how it was found, and what a person can do
// about it. Under them, what is known about the document itself. The document
// beside it stays plain markdown; everything Markbase adds is here.
//
// Every word of a flag is from its record (docs/doc-flags-pipeline.md): the
// quotes are the documents' own, the "how" line was written when it was found.

const BADGE: Record<FlagKind, string> = {
  conflict: "border-zinc-900 bg-[#e5ff6e] text-zinc-900",
  outdated: "border-foreground bg-foreground text-background",
  unchecked: "border-dashed border-foreground text-foreground",
};

/** What a quote is to its flag, said above it. */
function sideLabel(evidence: FlagEvidenceView, docId: string): string {
  const where = evidence.doc_id === docId ? "This document" : evidence.title || "Untitled";
  if (evidence.role === "outdated") return `${where} says`;
  if (evidence.role === "cause") return `Replaced by ${where}`;
  return where;
}

/** A quote from a document: press it to open the document at the passage. */
function Quote({ evidence, docId, onOpen }: { evidence: FlagEvidenceView; docId: string; onOpen?: (evidence: FlagEvidenceView) => void }) {
  const box = cn("block w-full rounded-[10px] border px-3 py-2.5 text-left", evidence.doc_id === docId && "border-foreground");
  const words = (
    <>
      <span className="block text-xs font-semibold text-muted-foreground">{sideLabel(evidence, docId)}</span>
      <span className="mt-1 block text-sm leading-relaxed">{evidence.quote}</span>
    </>
  );
  // A document since deleted has nowhere to go.
  if (!onOpen || !evidence.doc_id) return <div className={box}>{words}</div>;
  return (
    <button type="button" className={cn(box, "transition-colors hover:bg-muted")} title="Show in the document" onClick={() => onOpen(evidence)}>
      {words}
    </button>
  );
}

function FlagCard({
  flag,
  docId,
  editable,
  busy,
  onDismiss,
  onConfirm,
  confirming,
  onOpenQuote,
  onFix,
  comparing,
  onCompare,
  now,
}: {
  flag: FlagView;
  docId: string;
  editable: boolean;
  busy: boolean;
  onDismiss: () => void;
  onConfirm: () => void;
  confirming: boolean;
  onOpenQuote?: (evidence: FlagEvidenceView) => void;
  onFix?: () => void;
  /** This flag's other document is drawn beside this one. */
  comparing: boolean;
  /** Draw this flag's other document beside this one. Absent: the flag names no other document. */
  onCompare?: () => void;
  now: Date;
}) {
  const quotes = flag.evidence.filter((e) => e.quote);
  return (
    <li
      className={cn("rounded-[14px] border border-foreground px-4 py-3.5", comparing && "ring-2 ring-[#e5ff6e]")}
      data-testid={`flag-${flag.kind}`}
      data-comparing={comparing || undefined}
    >
      <div className="flex items-center gap-2">
        <span className={cn("inline-flex h-5 items-center rounded-[5px] border px-1.5 text-[11px] font-bold", BADGE[flag.kind])}>{FLAG_LABELS[flag.kind]}</span>
        <span className="ml-auto text-xs text-muted-foreground">{whenText(flag.found_at, now)}</span>
        {onCompare && (
          <button
            type="button"
            aria-label="Side by side"
            aria-pressed={comparing}
            title="Side by side"
            onClick={onCompare}
            className={cn("rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground", comparing && "bg-muted text-foreground")}
          >
            <Columns2 className="size-4" />
          </button>
        )}
      </div>
      {quotes.length > 0 && (
        <div className="mt-3 flex flex-col gap-2">
          {quotes.map((e, i) => (
            <Quote key={`${e.doc_id}-${i}`} evidence={e} docId={docId} onOpen={onOpenQuote} />
          ))}
        </div>
      )}
      <div className="mt-3 rounded-[9px] bg-muted px-3 py-2 text-[12.5px] leading-relaxed text-muted-foreground">
        <div className="text-[10.5px] font-bold uppercase tracking-wider">How Markbase flagged this</div>
        {flag.how}
      </div>
      {editable && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {flag.kind === "unchecked" ? (
            <Button size="sm" onClick={onConfirm} disabled={confirming}>
              {confirming ? "Confirming" : "Mark checked"}
            </Button>
          ) : onFix ? (
            <Button size="sm" onClick={onFix}>
              <Bot className="size-3.5" />
              Fix with agent
            </Button>
          ) : (
            <span className="text-xs text-muted-foreground">Edit the document to fix it.</span>
          )}
          <Button size="sm" variant="outline" onClick={onDismiss} disabled={busy}>
            {busy ? "Removing" : "Not a problem"}
          </Button>
        </div>
      )}
    </li>
  );
}

/** What is known about the document itself: who last checked it, and what changed since. */
function About({ timeline, now }: { timeline: Timeline | null; now: Date }) {
  const check = timeline?.last_check ?? null;
  const n = timeline?.changes_since ?? 0;
  return (
    <div className="mt-5 border-t pt-4" data-testid="flags-about">
      <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">About this document</div>
      <dl className="mt-2 grid grid-cols-[72px_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-[13px]">
        <dt className="text-muted-foreground">Checked</dt>
        <dd>{check ? `${check.name}, ${whenText(check.at, now)}` : "Nobody yet"}</dd>
        {check && (
          <>
            <dt className="text-muted-foreground">Since</dt>
            <dd>{n === 0 ? "Nothing changed" : `${n} ${n === 1 ? "change" : "changes"}`}</dd>
          </>
        )}
      </dl>
    </div>
  );
}

export function DocFlagsPanel({
  docId,
  flags,
  loading,
  editable,
  onDismiss,
  dismissing,
  error,
  onConfirm,
  confirming,
  timeline,
  onOpenQuote,
  onFix,
  comparing = null,
  onCompare,
  now = new Date(),
}: {
  docId: string;
  flags: FlagView[] | null;
  loading: boolean;
  /** Only an editor may confirm the document or remove a flag. */
  editable: boolean;
  onDismiss: (flagId: string) => void;
  dismissing: string | null;
  error: string | null;
  onConfirm: () => void;
  confirming: boolean;
  timeline: Timeline | null;
  /** Open a quote's document at the passage. Absent: quotes are not links. */
  onOpenQuote?: (evidence: FlagEvidenceView) => void;
  /** Hand a conflict or an outdated passage to the agent. Absent where there is no agent to hand it to. */
  onFix?: (flag: FlagView) => void;
  /** The flag whose other document is drawn beside this one. */
  comparing?: string | null;
  /** Draw a flag's other document beside this one. Absent: there is no room for it. */
  onCompare?: (flag: FlagView) => void;
  /** For a fixed "today" in tests. */
  now?: Date;
}) {
  if (!flags) {
    return <p className="text-xs text-muted-foreground">{loading ? "Loading the flags…" : "No flags yet."}</p>;
  }
  const sorted = [...flags].sort((a, b) => flagRank(a.kind) - flagRank(b.kind));
  return (
    <div data-testid="doc-flags">
      {sorted.length === 0 ? (
        <p className="text-[13.5px] leading-relaxed text-muted-foreground">Nothing flagged. No other document disagrees with this one.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {sorted.map((flag) => (
            <FlagCard
              key={flag.id}
              flag={flag}
              docId={docId}
              editable={editable}
              busy={dismissing === flag.id}
              onDismiss={() => onDismiss(flag.id)}
              onConfirm={onConfirm}
              confirming={confirming}
              onOpenQuote={onOpenQuote}
              onFix={onFix && (() => onFix(flag))}
              comparing={comparing === flag.id}
              onCompare={onCompare && sidesOf(flag, docId).theirs ? () => onCompare(flag) : undefined}
              now={now}
            />
          ))}
        </ul>
      )}
      {error && <p className="mt-3 text-xs text-destructive">{error}</p>}
      <About timeline={timeline} now={now} />
    </div>
  );
}
