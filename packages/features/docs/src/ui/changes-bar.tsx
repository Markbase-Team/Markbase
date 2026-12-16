"use client";

// The line under the text that says what the marks in it are: how many
// changes, by whom, since when, with "Mark all seen" and the baseline to
// compare with. For a document new to the reader, or one mostly rewritten,
// it is a banner instead, since marking every line would mark nothing.

import { Check, Eye, EyeOff } from "lucide-react";
import { relativeTime } from "@markbase/ui/relative-time";
import { changeAuthors, type ChangesFrom, type EventActor } from "@markbase/shared/docs";
import { authorColor, initialOf, namesOf } from "./doc-inline-changes";
import { isBaseline, type InlineChangesView } from "./use-inline-changes";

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

/** "since your last visit", "since Sam checked it", "since Jessie's last edit", "since your last edit". */
export function sinceText(from: ChangesFrom | null): string {
  if (!from) return "";
  if (from.kind === "visit") return "since your last visit";
  if (from.kind === "mine") return "since your last edit";
  if (from.kind === "check") return `since ${from.name} checked it`;
  return `since ${from.name}'s last edit`;
}

function BarButton({ onClick, children, accent }: { onClick: () => void; children: React.ReactNode; accent?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={
        accent
          ? "inline-flex items-center gap-1 rounded-md bg-[#e5ff6e] px-2 py-0.5 font-medium text-[#111] hover:brightness-95"
          : "inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
      }
    >
      {children}
    </button>
  );
}

export function ChangesBar({ view, checkName }: { view: InlineChangesView; checkName: string | null }) {
  const { changes, baseline } = view;
  if (!changes || changes.mode === "none") return null;
  const count = changes.units.length + changes.removed.reduce((n, r) => n + r.texts.length, 0);
  const authors = changeAuthors(changes);

  const picker = (
    <select
      aria-label="Show changes since"
      value={baseline}
      onChange={(e) => {
        if (isBaseline(e.target.value)) view.setBaseline(e.target.value);
      }}
      className="rounded-md border-none bg-transparent py-0.5 text-xs text-muted-foreground hover:bg-muted"
    >
      <option value="visit">Since my last visit</option>
      <option value="check" disabled={!checkName}>
        {checkName ? `Since ${checkName} checked it` : "Since last check"}
      </option>
      <option value="off">Hide changes</option>
    </select>
  );

  let summary: React.ReactNode;
  let actions: React.ReactNode;
  if (changes.mode === "new") {
    const created = changes.created;
    summary = (
      <>
        <span className="rounded bg-[#e5ff6e] px-1.5 font-semibold text-[#111]">New</span>
        {created && (
          <span className="inline-flex items-center gap-1.5">
            <Avatar actor={created.actor} /> Created by {created.actor.name} {relativeTime(created.at)}
          </span>
        )}
      </>
    );
    actions = (
      <BarButton accent onClick={view.markSeen}>
        <Check className="size-3.5" /> Mark as read
      </BarButton>
    );
  } else if (baseline === "off") {
    summary = <span>{count === 1 ? "1 change hidden" : `${count} changes hidden`}</span>;
    actions = (
      <BarButton onClick={() => view.setBaseline("visit")}>
        <Eye className="size-3.5" /> Show
      </BarButton>
    );
  } else {
    const rewrite = changes.mode === "rewrite";
    summary = (
      <>
        <span className="font-medium text-foreground">
          {rewrite ? `Rewritten by ${namesOf(authors.map((a) => a.actor))}` : count === 1 ? "1 change" : `${count} changes`}
        </span>
        {changes.from && <span>{sinceText(changes.from)}</span>}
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
        {rewrite && (
          <BarButton onClick={() => view.setShowRewrite(!view.showRewrite)}>
            {view.showRewrite ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
            {view.showRewrite ? "Hide changes" : "Show changes"}
          </BarButton>
        )}
        <BarButton accent onClick={view.markSeen}>
          <Check className="size-3.5" /> Mark all seen
        </BarButton>
      </>
    );
  }

  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-t py-1.5 pr-4 pl-6 text-xs text-muted-foreground" data-testid="changes-bar" data-mode={changes.mode}>
      {summary}
      <span className="ml-auto inline-flex items-center gap-1">
        {changes.mode !== "new" && picker}
        {actions}
      </span>
    </div>
  );
}
