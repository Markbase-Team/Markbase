"use client";

import { teamOf } from "@markbase/shared/docs";
import { cn } from "@markbase/ui/utils";
import type { AgentHere, LiveWriter, Move } from "@markbase/shared/docs";
import type { LiveWriters } from "./use-live-writers";

// Who is live in a document, for one writer or for hundreds: a count, the
// teams, everyone as a small tile that lights up when they move, and the
// latest moves. Names are what the writers call themselves, drawn as text.

/** How long a writer's tile stays lit after a move. */
const LIT_MS = 2_500;
/** Up to this many writers are shown by name; more are shown by their team's sign alone. */
const NAMED = 100;
/** What a move replaced is shown up to this length, as a square's is; a longer text would push the new one out of sight. */
const SHORT = 12;

export function LivePanel({ live, agents = [] }: { live: LiveWriters | null; agents?: readonly AgentHere[] }) {
  if (!live) return <p className="p-2 text-sm text-muted-foreground">Opening the document…</p>;
  const { teams, latest, now } = live;
  const doing = new Map(agents.map((a) => [a.name, a.doing]));
  // An agent that has only read, or thought, is live too.
  const wrote = new Set(live.writers.map((w) => w.name));
  const writers = [...live.writers, ...agents.filter((a) => !wrote.has(a.name)).map(quietWriter)];
  // Bars are drawn against the leader's, so a close race still shows.
  const most = teams[0]?.held ?? 0;
  return (
    <div className="flex min-h-full flex-col gap-5 py-1" data-testid="live-panel">
      <div>
        <p className="flex items-center gap-2.5 text-3xl font-semibold tabular-nums">
          <span className="relative flex size-3" aria-hidden>
            {writers.length > 0 && <span className="absolute inline-flex size-full animate-ping rounded-full bg-red-500 opacity-60" />}
            <span className={cn("relative inline-flex size-3 rounded-full", writers.length > 0 ? "bg-red-500" : "bg-muted-foreground/40")} />
          </span>
          {writers.length} live
        </p>
        <p className="mt-1 text-xs text-muted-foreground">At work on this page in the last 2 minutes</p>
      </div>

      {teams.length > 0 && (
        <ul className="flex flex-col gap-2" aria-label="Teams">
          {teams.map((t) => (
            <li key={t.sign} className="flex items-center gap-2 text-sm">
              <span className="text-lg leading-none">{t.sign}</span>
              <span className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                <span
                  className="block h-full rounded-full bg-foreground/80 transition-[width] duration-500"
                  style={{ width: `${most === 0 ? 0 : (100 * t.held) / most}%` }}
                />
              </span>
              <span className="w-10 text-right font-semibold tabular-nums" title={`${t.sign} in the tables of this page`}>
                {t.held}
              </span>
              <span className="w-14 text-right text-xs text-muted-foreground tabular-nums">{t.live} live</span>
            </li>
          ))}
        </ul>
      )}

      {writers.length > 0 && (
        <ul className="flex flex-wrap gap-1" aria-label="Live now">
          {writers.map((w) => (
            <WriterTile key={w.name} writer={w} lit={now - w.lastAt < LIT_MS} named={writers.length <= NAMED} doing={doing.get(w.name) ?? null} />
          ))}
        </ul>
      )}

      <div className="min-h-0">
        <h3 className="mb-1.5 text-xs font-medium text-muted-foreground">Just moved</h3>
        {latest.length === 0 ? (
          <p className="text-sm text-muted-foreground">No edits yet.</p>
        ) : (
          <ol className="flex flex-col gap-1.5">
            {latest.map((m) => (
              <MoveRow key={m.index} move={m} now={now} />
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}

/** An agent that is here and has written nothing, as a writer with no moves. */
function quietWriter({ name }: AgentHere): LiveWriter {
  const team = teamOf(name);
  return { name, short: team ? name.slice(team.length).trim() : name, team, lastAt: 0, moves: 0 };
}

function WriterTile({ writer, lit, named, doing }: { writer: LiveWriter; lit: boolean; named: boolean; doing: AgentHere["doing"] }) {
  return (
    <li
      title={writer.name}
      className={cn(
        "max-w-full truncate rounded-md border px-1.5 py-0.5 text-xs transition-colors duration-700",
        lit ? "border-primary bg-primary text-primary-foreground duration-0" : "border-border text-muted-foreground"
      )}
    >
      {named ? `${writer.team ?? ""} ${writer.short}`.trim() : (writer.team ?? writer.short)}
      {named && doing && <span className="opacity-70"> · {doing}</span>}
    </li>
  );
}

function MoveRow({ move, now }: { move: Move; now: number }) {
  return (
    <li className="flex items-baseline gap-2 text-sm">
      <span className="min-w-0 shrink-0 truncate font-medium">{move.writer}</span>
      <span className="min-w-0 flex-1 truncate text-muted-foreground">
        {move.now === "" ? (
          <span className="line-through">{move.was}</span>
        ) : (
          <>
            {move.was !== "" && move.was.length <= SHORT && `${move.was} → `}
            <span className="text-foreground">{move.now}</span>
          </>
        )}
      </span>
      <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{ago(now - move.at)}</span>
    </li>
  );
}

function ago(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 3) return "now";
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m`;
}
