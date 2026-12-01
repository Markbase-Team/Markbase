"use client";

import { Bot, UserRound } from "lucide-react";
import type { AgentReadReport, LineWriter } from "@markbase/shared/docs";
import { cn } from "@markbase/ui/utils";
import { useDocAnalytics } from "./use-doc-analytics";

// The Analytics panel: which agents read this document and for whom, and who
// wrote what is in it now — a person, or an agent, and whose agent. Both come
// from GET /docs/:id/analytics (see use-doc-analytics), the call an agent's
// tool makes too, already worded ("Jessie's Claude"). What agents do is
// known only where their hooks report it. The hooks come with Markbase: the
// desktop app adds them at launch and `markbase mcp install` adds them to
// every agent it connects, which the empty state says.
//
// Sections are set apart by their headings and space; there are no rules.

/** The mark beside a writer: lime for an agent, grey for a person, both for a mix. */
function WriterMark({ writer }: { writer: LineWriter }) {
  if (writer.kind === "unrecorded") {
    return <span className="size-4 shrink-0 rounded-full border border-dashed border-muted-foreground/60" />;
  }
  const agent = writer.kind === "agent" || writer.kind === "mixed";
  return (
    <span
      className={cn(
        "flex size-4 shrink-0 items-center justify-center rounded-full",
        agent ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
      )}
    >
      {agent ? <Bot className="size-3" /> : <UserRound className="size-3" />}
    </span>
  );
}

function when(at: number): string {
  return new Date(at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function ReadRow({ read }: { read: AgentReadReport }) {
  return (
    <li className="flex items-center gap-2 rounded-lg bg-muted/60 px-2.5 py-2">
      <span className="flex size-4 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
        <Bot className="size-3" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{read.text}</span>
        <span className="block truncate text-muted-foreground">last {when(read.lastAt)}</span>
      </span>
      <span className="shrink-0 text-sm font-semibold tabular-nums">{read.count}</span>
    </li>
  );
}

export function DocAnalytics({ docId }: { docId: string }) {
  const { analytics, loading } = useDocAnalytics(docId, true);
  if (loading && !analytics) return <p className="text-xs text-muted-foreground">Loading analytics…</p>;
  const reads = analytics?.reads ?? [];
  const credit = analytics?.credit ?? null;

  const totalReads = reads.reduce((sum, r) => sum + r.count, 0);
  return (
    <div className="space-y-7 text-xs" data-testid="doc-analytics">
      <section className="space-y-2">
        <h3 className="flex items-baseline justify-between text-sm font-semibold">
          Read by agents
          {totalReads > 0 && (
            <span className="text-xs font-normal text-muted-foreground">
              {totalReads} {totalReads === 1 ? "read" : "reads"}
            </span>
          )}
        </h3>
        {reads.length === 0 ? (
          <p className="text-muted-foreground">
            No agent has read this file yet. Reads by Claude Code, Codex and Cursor show here once
            the desktop app or{" "}
            <code className="rounded bg-muted px-1 py-0.5">npx @markbase/cli mcp install</code> has
            connected them.
          </p>
        ) : (
          <ul className="space-y-1.5">
            {reads.map((read) => (
              <ReadRow key={`${read.owner ?? ""}/${read.agent}`} read={read} />
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-2">
        <h3 className="text-sm font-semibold">Who wrote it</h3>
        {!credit || credit.lines === 0 ? (
          <p className="text-muted-foreground">Nothing written yet.</p>
        ) : (
          <ul className="space-y-2.5">
            {credit.shares.map((share) => {
              const percent = Math.round((share.lines / credit.lines) * 100);
              return (
                <li key={share.text} className="space-y-1">
                  <div className="flex items-center gap-2">
                    <WriterMark writer={share.writer} />
                    <span className="min-w-0 flex-1 truncate font-medium">{share.text}</span>
                    <span className="shrink-0 text-muted-foreground tabular-nums">
                      {percent}% · {share.lines} {share.lines === 1 ? "line" : "lines"}
                    </span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                    <div
                      className={cn(
                        "h-full rounded-full",
                        share.writer.kind === "agent" || share.writer.kind === "mixed"
                          ? "bg-[#c7e600]"
                          : "bg-foreground"
                      )}
                      style={{ width: `${Math.max(percent, 2)}%` }}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {credit && credit.ranges.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-sm font-semibold">Line by line</h3>
          <ol className="space-y-1.5">
            {credit.ranges.map((range) => (
              <li key={range.from} className="flex gap-2 rounded-lg bg-muted/60 px-2.5 py-2">
                <WriterMark writer={range.writer} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="truncate font-medium">{range.text}</span>
                    <span className="shrink-0 text-muted-foreground tabular-nums">
                      {range.from === range.to ? `line ${range.from}` : `lines ${range.from}–${range.to}`}
                    </span>
                  </span>
                  <span className="block truncate text-muted-foreground">{range.preview}</span>
                </span>
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}
