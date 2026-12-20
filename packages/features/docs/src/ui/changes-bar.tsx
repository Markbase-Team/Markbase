"use client";

// The line under the text that says what the marks in it are: how many
// revisions, by whom, with Accept all and Reject all, Show or Hide, and the
// switch for track changes. A document mostly rewritten gets a banner
// instead, since marking every line would mark nothing.

import { Check, Eye, EyeOff, ToggleLeft, ToggleRight, X } from "lucide-react";
import { changeAuthors, type EventActor } from "@markbase/shared/docs";
import { authorColor, initialOf, namesOf } from "./doc-inline-changes";
import type { InlineChangesView } from "./use-inline-changes";

function Avatar({ actor }: { actor: EventActor }) {
  return (
    <span
      className={`inline-flex size-4 items-center justify-center text-[9px] font-bold text-white ${actor.agent ? "rounded" : "rounded-full"}`}
      style={{ backgroundColor: authorColor(actor.name) }}
      aria-hidden="true"
    >
      {initialOf(actor)}
    </span>
  );
}

function BarButton({ onClick, children, accent, disabled }: { onClick: () => void; children: React.ReactNode; accent?: boolean; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={
        accent
          ? "inline-flex items-center gap-1 rounded-md bg-[#e5ff6e] px-2 py-0.5 font-medium text-[#111] hover:brightness-95 disabled:opacity-50"
          : "inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
      }
    >
      {children}
    </button>
  );
}

/** Track changes on or off, for the bar. */
function TrackingSwitch({ view }: { view: InlineChangesView }) {
  const on = view.tracking === true;
  return (
    <BarButton onClick={() => void view.setTracking(!on)} disabled={view.busy}>
      {on ? <ToggleRight className="size-3.5" /> : <ToggleLeft className="size-3.5" />}
      {on ? "Tracking on" : "Tracking off"}
    </BarButton>
  );
}

export function ChangesBar({ view }: { view: InlineChangesView }) {
  const { changes, shown, busy } = view;
  if (!changes) return null;
  const count = changes.units.length + changes.removed.length;
  const canReview = view.tracking !== null;
  // Nothing to review: the bar stays away, unless tracking is off, which is worth knowing.
  if (count === 0 && view.tracking !== false) return null;
  // A run of removed lines is one revision (one id to accept or reject), so it counts once per author here too.
  const authors = changeAuthors({ units: changes.units, removed: changes.removed.map((r) => ({ ...r, texts: r.texts.slice(0, 1) })) });
  const rewrite = changes.mode === "rewrite";

  let summary: React.ReactNode;
  let actions: React.ReactNode = null;
  if (count === 0) {
    summary = <span>Track changes is off. Edits are not marked.</span>;
  } else if (!shown) {
    summary = <span>{count === 1 ? "1 revision hidden" : `${count} revisions hidden`}</span>;
    actions = (
      <BarButton onClick={() => view.setShown(true)}>
        <Eye className="size-3.5" /> Show
      </BarButton>
    );
  } else {
    summary = (
      <>
        <span className="font-medium text-foreground">
          {rewrite ? `Rewritten by ${namesOf(authors.map((a) => a.actor))}` : count === 1 ? "1 revision" : `${count} revisions`}
        </span>
        {!rewrite &&
          authors.map(({ actor, count: n }) => (
            <span key={actor.name} className="inline-flex items-center gap-1">
              <Avatar actor={actor} /> {actor.name} {n}
            </span>
          ))}
        {rewrite && <span>{count} of {changes.total} blocks</span>}
      </>
    );
    actions = (
      <>
        {rewrite ? (
          <BarButton onClick={() => view.setShowRewrite(!view.showRewrite)}>
            {view.showRewrite ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
            {view.showRewrite ? "Hide marks" : "Show marks"}
          </BarButton>
        ) : (
          <BarButton onClick={() => view.setShown(false)}>
            <EyeOff className="size-3.5" /> Hide
          </BarButton>
        )}
        {canReview && (
          <>
            <BarButton onClick={() => void view.review("reject", "all")} disabled={busy}>
              <X className="size-3.5" /> Reject all
            </BarButton>
            <BarButton accent onClick={() => void view.review("accept", "all")} disabled={busy}>
              <Check className="size-3.5" /> Accept all
            </BarButton>
          </>
        )}
      </>
    );
  }

  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-t py-1.5 pr-4 pl-6 text-xs text-muted-foreground" data-testid="changes-bar" data-mode={changes.mode}>
      {summary}
      {view.error && <span className="text-red-600 dark:text-red-400">{view.error}</span>}
      <span className="ml-auto inline-flex items-center gap-1">
        {canReview && <TrackingSwitch view={view} />}
        {actions}
      </span>
    </div>
  );
}
