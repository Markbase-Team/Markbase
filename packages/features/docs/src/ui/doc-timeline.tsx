"use client";

import { useState } from "react";
import { Bot, Check, CircleCheck, GitMerge, Siren } from "lucide-react";
import { eventLine, isCard, type DocEvent, type Timeline } from "@markbase/shared/docs";
import { Button } from "@markbase/ui/button";
import { cn } from "@markbase/ui/utils";
import { TrackingSwitch } from "./tracking-switch";

// The Timeline panel: what happened to this document, oldest first, in two
// tiers like an issue's activity feed. Grey one-line sentences for the small
// things (a property set, a check, a PR merged, an incident), each with a
// chip for the linked thing; cards for changes to the text, with who, when
// and the new text. The entries after the last check carry the lime mark the
// document itself uses on its changed blocks.
//
// Under the feed, one line a person reads in a second: who checked it, when,
// how much changed since; and one button, Confirm, for anyone. Most changes
// are an agent's, so the reader is the one who vouches.
//
// A card for a change to the text opens that version in the main area, where
// it can be read whole and restored: the timeline is the document's history.
//
// Every word of a line is a fixed template filled from a record
// (@markbase/shared/docs, eventLine). Nothing here is prose a model wrote.

/** How many entries show before "earlier" is asked for. */
const SHOWN = 12;

/** "Today 02:58", "Yesterday 17:40", "Nov 22" (with the year when it isn't this one). */
export function whenText(iso: string, now: Date = new Date()): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(now) - day(at)) / 86_400_000);
  const time = at.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false });
  if (days === 0) return `Today ${time}`;
  if (days === 1) return `Yesterday ${time}`;
  return at.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(at.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
}

/** The mark on the rail: who or what the entry is from. */
function Mark({ event }: { event: DocEvent }) {
  const base = "absolute -left-9 top-2.5 flex size-[23px] items-center justify-center rounded-full text-[10.5px] font-semibold";
  switch (event.kind) {
    case "doc.confirmed":
      return (
        <span className={cn(base, "bg-green-700 text-white")}>
          <Check className="size-3" strokeWidth={3.5} />
        </span>
      );
    case "pr.merged":
    case "commit.pushed":
      return (
        <span className={cn(base, "border bg-background text-violet-600")}>
          <GitMerge className="size-3" />
        </span>
      );
    case "incident.triggered":
      return (
        <span className={cn(base, "border bg-background text-red-600")}>
          <Siren className="size-3" />
        </span>
      );
    case "incident.resolved":
      return (
        <span className={cn(base, "border bg-background text-green-700")}>
          <CircleCheck className="size-3" />
        </span>
      );
    default:
      return event.actor.agent ? (
        <span className={cn(base, "bg-primary text-primary-foreground")}>
          <Bot className="size-3" />
        </span>
      ) : (
        <span className={cn(base, "bg-foreground text-background")}>{event.actor.name.slice(0, 1).toUpperCase()}</span>
      );
  }
}

function Chip({ text, url }: { text: string; url: string | null }) {
  const className = "inline-flex items-center rounded-[5px] border px-1.5 text-[12px] text-foreground align-baseline whitespace-nowrap";
  return url ? (
    <a href={url} target="_blank" rel="noreferrer" className={cn(className, "hover:bg-muted")}>
      {text}
    </a>
  ) : (
    <span className={className}>{text}</span>
  );
}

function Line({ event, now }: { event: DocEvent; now: Date }) {
  const line = eventLine(event);
  return (
    <div className="flex items-baseline gap-2.5 pt-0.5 text-[13.5px] leading-relaxed text-muted-foreground">
      <span className="min-w-0 flex-1">
        {line.who ? (
          // "Sam merged #512 …", "Jessie checked it"
          <>
            <b className="font-medium text-foreground">{line.who}</b> {line.verb}
            {line.chip && (
              <>
                {" "}
                <Chip text={line.chip.text} url={line.chip.url} />
              </>
            )}
          </>
        ) : (
          // "INC-530 triggered …": the thing comes first, then what happened to it
          <>
            {line.chip && <Chip text={line.chip.text} url={line.chip.url} />} {line.verb}
          </>
        )}
        {line.rest}
      </span>
      <span className="shrink-0 text-xs text-muted-foreground/80">{whenText(event.at, now)}</span>
    </div>
  );
}

function Card({ event, since, now, open, onOpen }: { event: DocEvent; since: boolean; now: Date; open: boolean; onOpen?: () => void }) {
  const line = eventLine(event);
  const Box = onOpen ? "button" : "div";
  return (
    <Box
      {...(onOpen ? { type: "button" as const, onClick: onOpen, "aria-pressed": open, title: open ? "Back to the document" : "Open this version" } : {})}
      className={cn(
        "block w-full rounded-[10px] border px-4 py-3.5 text-left",
        since && "border-l-[3px] border-l-[#c7e600] bg-[#fbffe9] dark:bg-primary/10",
        onOpen && "hover:bg-muted/60",
        open && "ring-2 ring-foreground/30",
      )}
    >
      {/* Spans, not divs: the card can be a button, which holds phrasing content only. */}
      <span className="flex items-baseline gap-2 text-[13.5px]">
        <b className="font-semibold">{line.who}</b>
        <span className="text-xs text-muted-foreground">{line.verb}</span>
        <span className="ml-auto shrink-0 text-xs text-muted-foreground/80">{whenText(event.at, now)}</span>
      </span>
      {event.fields.text ? (
        <span className="mt-2.5 block whitespace-pre-wrap text-sm leading-relaxed">{event.fields.text}</span>
      ) : event.fields.gone ? (
        // Only words taken out: say which, struck through in the red the document uses.
        <del className="mt-2.5 block whitespace-pre-wrap text-sm leading-relaxed text-red-700 dark:text-red-300">{event.fields.gone}</del>
      ) : (
        <span className="mt-2 block text-xs text-muted-foreground">Empty lines removed.</span>
      )}
    </Box>
  );
}

export function DocTimeline({
  timeline,
  loading,
  editable,
  onConfirm,
  confirming,
  error,
  checks = true,
  tracking = null,
  onTracking,
  openVersion = null,
  onOpenVersion,
  onOlder,
  loadingOlder = false,
  now = new Date(),
}: {
  timeline: Timeline | null;
  loading: boolean;
  /** Only an editor may confirm. */
  editable: boolean;
  onConfirm: () => void;
  confirming: boolean;
  error: string | null;
  /** Whether the document can be checked here: not on a share link, nor in a file with no server copy. */
  checks?: boolean;
  /** Track changes, for someone who can edit: on or off. Null: no switch. */
  tracking?: boolean | null;
  onTracking?: (on: boolean) => void;
  /** The version open in the main area, if any. */
  openVersion?: number | null;
  /** Open a version in the main area; null goes back to the document. */
  onOpenVersion?: (index: number | null) => void;
  /** List the edits before the ones listed, when the server left some out (`timeline.older`). */
  onOlder?: () => void;
  loadingOlder?: boolean;
  /** For a fixed "today" in tests. */
  now?: Date;
}) {
  const [all, setAll] = useState(false);
  if (!timeline) {
    return <p className="text-xs text-muted-foreground">{loading ? "Loading the timeline…" : "No timeline yet."}</p>;
  }
  const events = timeline.events;
  const hidden = all ? 0 : Math.max(0, events.length - SHOWN);
  const shown = events.slice(hidden);
  const sinceMs = timeline.last_check ? Date.parse(timeline.last_check.at) : Infinity;

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="doc-timeline">
      {tracking !== null && onTracking && <TrackingSwitch on={tracking} onChange={onTracking} className="mb-3 w-fit" />}
      <div className="quiet-scrollbar min-h-0 flex-1 overflow-y-auto pr-1">
        {hidden > 0 && (
          <button type="button" onClick={() => setAll(true)} className="pb-3 text-xs text-muted-foreground hover:text-foreground">
            Show {hidden} earlier {hidden === 1 ? "change" : "changes"}
          </button>
        )}
        {hidden === 0 && timeline.older !== undefined && onOlder && (
          <button type="button" onClick={onOlder} disabled={loadingOlder} className="pb-3 text-xs text-muted-foreground hover:text-foreground disabled:opacity-60">
            {loadingOlder ? "Loading older edits…" : "Show older edits"}
          </button>
        )}
        {events.length === 0 ? (
          <p className="text-xs text-muted-foreground">Nothing has happened to this document yet.</p>
        ) : (
          <ol className="relative ml-1 pl-9 before:absolute before:bottom-3.5 before:left-[11px] before:top-3.5 before:w-px before:bg-border">
            {shown.map((event) => (
              <li key={event.id} className="relative py-3">
                <Mark event={event} />
                {isCard(event) ? (
                  <Card
                    event={event}
                    since={Date.parse(event.at) > sinceMs}
                    now={now}
                    open={event.fields.version !== undefined && event.fields.version === openVersion}
                    onOpen={versionOpener(event, openVersion, onOpenVersion)}
                  />
                ) : (
                  <Line event={event} now={now} />
                )}
              </li>
            ))}
          </ol>
        )}
      </div>
      {checks && <ConfirmBar timeline={timeline} editable={editable} onConfirm={onConfirm} confirming={confirming} error={error} now={now} />}
    </div>
  );
}

/** What clicking a change's card does: open its version, or close it when it is the open one. */
function versionOpener(event: DocEvent, open: number | null, onOpen?: (index: number | null) => void): (() => void) | undefined {
  const version = event.fields.version;
  if (!onOpen || version === undefined) return undefined;
  return () => onOpen(version === open ? null : version);
}

/** One line: who checked it, when, how much changed since. One button: Confirm. */
function ConfirmBar({
  timeline,
  editable,
  onConfirm,
  confirming,
  error,
  now,
}: {
  timeline: Timeline;
  editable: boolean;
  onConfirm: () => void;
  confirming: boolean;
  error: string | null;
  now: Date;
}) {
  const check = timeline.last_check;
  const n = timeline.changes_since;
  const settled = check !== null && n === 0;
  const first = check ? `${check.name} checked this ${whenText(check.at, now).replace(/^Today /, "today at ").replace(/^Yesterday /, "yesterday at ")}.` : "Nobody has checked this yet.";
  const second = !check ? "Confirm it once you have read it." : n === 0 ? "Nothing changed since." : `${n} ${n === 1 ? "change" : "changes"} since, highlighted in the document.`;
  return (
    <div className={cn("-mx-4 mt-2 shrink-0 border-t px-4 pb-1 pt-4", settled && "bg-green-50 dark:bg-green-950/30")} data-testid="confirm-bar">
      <div className="flex items-center gap-3.5">
        <div className="min-w-0 flex-1 text-[13.5px] leading-relaxed">
          <strong className="font-semibold">{first}</strong>
          <br />
          <span className="text-muted-foreground">{second}</span>
        </div>
        {settled ? (
          <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-green-700 text-white">
            <Check className="size-3.5" strokeWidth={3.5} />
          </span>
        ) : (
          editable && (
            <Button
              variant="accent"
              size="cta"
              onClick={onConfirm}
              disabled={confirming}
              title="Confirm the current text is right. The next meaningful edit ends it."
            >
              <Check strokeWidth={2.5} />
              {confirming ? "Confirming…" : "Confirm"}
            </Button>
          )
        )}
      </div>
      {error && <p className="mt-2 text-xs text-destructive">{error}</p>}
    </div>
  );
}
