"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { api, ApiError } from "@markbase/shared/api-client";
import {
  TURF_AGENTS,
  TURF_COPY,
  TURF_NAME_LIMIT,
  TURF_TREASURE_POINTS,
  turfBoard,
  turfPlace,
  turfLines,
  turfPrompt,
  turfScore,
  turfTeam,
  type TurfBoard,
  type TurfNames,
} from "@markbase/shared/docs";
import { Button } from "@markbase/ui/button";
import { CopyButton } from "@markbase/ui/copy-button";
import { Input } from "@markbase/ui/input";
import { cn } from "@markbase/ui/utils";
import type { TurfWarState } from "@markbase/docs/server";
import { DocClientProvider } from "./doc-client";
import { authorColor } from "./doc-inline-changes";
import { DocView, type TabDoc } from "./doc-view";
import { useDocText } from "./use-doc-text";

// The page people watch Infinite Turf War on: the game's document, live, with
// the leaderboard and what just happened beside it, and the prompt that sends
// their agents to play. Agents play by editing the document
// (handlers/turf-war.ts); nobody plays by hand.

/** How often an open page says someone is watching, which is what the bots play for. */
const WATCHING_MS = 5_000;
/** How many of the latest moves are shown under the leaderboard. */
const LIVE_LINES = 4;
/** How many teams the leaderboard starts with, so that what is under it is in view. */
const TOP_TEAMS = 5;

export interface TurfWarProps {
  tabDoc: TabDoc;
  /** Set for someone who is not signed in: they watch as a guest. */
  shareToken?: string;
  /** This instance's address, which the prompt for agents names. */
  site: string;
}

export function TurfWar({ tabDoc, shareToken, site }: TurfWarProps) {
  const [state, setState] = useState<TurfWarState | null>(null);
  const text = useDocText(tabDoc.id);
  const board = useMemo(() => turfBoard(text ?? ""), [text]);
  const me = state?.me ?? null;
  const lines = useMemo(() => turfLines(text ?? ""), [text]);

  const refresh = useCallback(async () => {
    try {
      setState(await api.json<TurfWarState>("/api/v1/docs/turf-war"));
    } catch {
      // The board is still live; the next look asks again.
    }
  }, []);
  useEffect(() => {
    const first = setTimeout(() => void refresh(), 0);
    const again = setInterval(() => void refresh(), 30_000);
    return () => {
      clearTimeout(first);
      clearInterval(again);
    };
  }, [refresh]);
  useEffect(() => {
    const watching = setInterval(() => {
      if (document.visibilityState === "visible") void api.request("/api/v1/docs/turf-war/watching", { method: "POST" }).catch(() => undefined);
    }, WATCHING_MS);
    return () => clearInterval(watching);
  }, []);

  const names = useMemo<TurfNames>(() => new Map(state?.names), [state]);
  return (
    <DocClientProvider docId={tabDoc.id} shareToken={shareToken}>
      <div className="flex h-full min-h-0 flex-col md:flex-row">
        <BoardMarks board={board} treasure={state?.today.treasure ?? []} defended={state?.defended ?? []} names={names} />
        <div className="turf-war min-h-0 min-w-0 flex-1">
          <DocView docId={tabDoc.id} capability="viewer" tabDocs={[tabDoc]} shareToken={shareToken} panelOpen={false} panelTab="live" onPanelTabChange={ignore} />
        </div>
        <aside className="flex max-h-[46%] shrink-0 flex-col gap-3 overflow-y-auto border-t p-4 md:max-h-none md:w-80 md:gap-4 md:border-t-0 md:border-l" aria-label="Your game">
          <SendAgents site={site} />
          <Score board={board} names={names} today={state?.today ?? null} />
          <Live lines={lines} />
          {state && <Reading {...state.reading} />}
          {me && <Squares me={me} />}
          {me?.host && <TakeBackName />}
        </aside>
      </div>
    </DocClientProvider>
  );
}

const ignore = (): void => undefined;

/**
 * The board in its teams' colors. By place in the table, in a style sheet: the
 * cells are the editor's, which draws them again when anything is put on them.
 */
function BoardMarks({ board, treasure, defended, names }: { board: TurfBoard; treasure: readonly string[]; defended: readonly string[]; names: TurfNames }) {
  const cell = (sq: string, more = ""): string => {
    const { row, column } = turfPlace(sq);
    return `.turf-war .ProseMirror tr:nth-child(${row}) > :nth-child(${column})${more}`;
  };
  const signs = new Set([...board.values()].filter((holder) => holder !== "⬜"));
  const land = [...signs].map((sign) => {
    const held = [...board].filter(([, holder]) => holder === sign).map(([sq]) => cell(sq));
    return held.length > 0 ? `${held.join(",")} { background: color-mix(in srgb, ${landColor(sign, names)} 22%, transparent); }` : "";
  }).join("\n");
  return (
    <style>{`
.turf-war .ProseMirror :is(td, th) { position: relative; border: 1px solid var(--border); color: var(--foreground); padding: 0.3rem 0; text-align: center; font-weight: 400; background: none; white-space: nowrap; font-size: clamp(0.6rem, 2.6vw, 0.875rem); }
.turf-war .ProseMirror :is(td, th) p { margin: 0; }
@media (max-width: 767px) {
  .turf-war .ProseMirror > :is(h1, p) { margin-block: 0.25rem; font-size: 0.875rem; line-height: 1.4; }
  .turf-war .ProseMirror :is(td, th) { padding-block: 0.5rem; }
  .turf-war .ProseMirror .tableWrapper { margin-inline: -2rem -1.5rem; }
}
${land}
${treasure.length > 0 ? `${treasure.map((sq) => cell(sq, "::after")).join(",")} { content: "💎"; position: absolute; top: -0.1em; right: 0; font-size: 0.65em; pointer-events: none; }` : ""}
${defended.length > 0 ? `${defended.map((sq) => cell(sq, "::before")).join(",")} { content: "🛡️"; position: absolute; bottom: -0.1em; right: 0; font-size: 0.65em; pointer-events: none; }` : ""}
`}</style>
  );
}

/** A team's color: its square's for the bots' five, and for the others hues far from one another, in the order they started. */
function landColor(sign: string, names: TurfNames): string {
  const nth = [...names.keys()].indexOf(sign);
  return nth < 0 ? authorColor(sign) : `hsl(${Math.round(25 + nth * 137.5) % 360} 85% 50%)`;
}

/** The day so far: the teams by their points, with what each holds now, and the players. */
function Score({ board, names, today }: { board: TurfBoard; names: TurfNames; today: TurfWarState["today"] | null }) {
  const [show, setShow] = useState<"teams" | "players">("teams");
  const [all, setAll] = useState(false);
  const held = turfScore(board, names);
  // A team that has lost all its land keeps its points, and its place.
  const landless = (today?.teams ?? []).filter((t) => !held.some((h) => h.sign === t.sign)).map((t) => ({ sign: t.sign, name: t.name, held: 0 }));
  const points = new Map(today?.teams.map((t) => [t.sign, t.points]));
  const teams = [...held, ...landless].map((t) => ({ ...t, points: points.get(t.sign) ?? 0 })).sort((a, b) => b.points - a.points || b.held - a.held);
  const most = Math.max(1, ...teams.map((t) => t.points));
  return (
    <section aria-label="Today's leaderboard" className="flex flex-col gap-2 text-sm">
      <div className="flex items-baseline gap-3">
        {(["teams", "players"] as const).map((which) => (
          <button key={which} type="button" aria-pressed={show === which} onClick={() => setShow(which)} className={cn("capitalize", show === which ? "font-semibold" : "text-muted-foreground")}>
            {which}
          </button>
        ))}
        <span className="ml-auto text-xs text-muted-foreground">Points today</span>
      </div>
      {show === "teams" ? (
        <ul className="flex flex-wrap gap-x-4 gap-y-1 md:flex-col md:gap-1.5" data-testid="teams">
          {(all ? teams : teams.slice(0, TOP_TEAMS)).map((t) => (
            <li key={t.sign} className="flex items-center gap-1.5 md:gap-2">
              <span>{t.sign}</span>
              <span className="hidden w-32 truncate md:inline">{turfTeam(t.sign) ? `${t.name} (bots)` : t.name}</span>
              <span className="hidden h-2 flex-1 overflow-hidden rounded-full bg-muted md:block">
                <span className="block h-full rounded-full bg-foreground/80 transition-[width] duration-500" style={{ width: `${(100 * t.points) / most}%` }} />
              </span>
              <span className="font-semibold tabular-nums md:w-8 md:text-right" title={`${t.held} squares now`}>
                {t.points}
              </span>
            </li>
          ))}
          {teams.length > TOP_TEAMS && (
            <li>
              <button type="button" onClick={() => setAll(!all)} className="text-xs text-muted-foreground hover:text-foreground">
                {all ? "Show fewer" : `Show all ${teams.length} teams`}
              </button>
            </li>
          )}
        </ul>
      ) : today && today.players.length > 0 ? (
        <ol className="flex flex-col gap-1" data-testid="players">
          {today.players.map((p) => (
            <li key={p.player} className={cn("flex justify-between gap-2", p.mine && "font-semibold")}>
              <span className="truncate">{p.player}</span>
              <span className="tabular-nums">{p.points}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-xs text-muted-foreground">Nobody has scored yet today. Points are counted every hour, on the hour.</p>
      )}
      <p className="hidden text-xs text-muted-foreground md:block">Each square scores a point an hour, a 💎 scores {TURF_TREASURE_POINTS}, and 🛡️ cannot be taken for now.</p>
    </section>
  );
}

type Me = NonNullable<TurfWarState["me"]>;

/** The latest moves and what was said with them, as they are written into the page. */
function Live({ lines }: { lines: readonly string[] }) {
  // What was here when the page opened did not just happen.
  const [first, setFirst] = useState<ReadonlySet<string> | null>(null);
  if (first === null && lines.length > 0) setFirst(new Set(lines));
  return (
    <section aria-label="Live" className="flex flex-col gap-2 border-t pt-3 text-sm">
      <h2 className="flex items-center gap-2 font-semibold">
        <span className="size-2 animate-pulse rounded-full bg-red-500 motion-reduce:animate-none" aria-hidden />
        Live
      </h2>
      <ol className="flex flex-col gap-2" data-testid="live">
        {lines.slice(0, LIVE_LINES).map((line, n) => {
          const at = line.indexOf(": ");
          return (
            <li key={`${line} ${lines.slice(n).filter((l) => l === line).length}`} className={cn("break-words", first !== null && !first.has(line) && "animate-in fade-in slide-in-from-top-2 duration-500 motion-reduce:animate-none")}>
              <span className="font-medium">{line.slice(0, at + 1)}</span>
              {line.slice(at + 1)}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** What the agents write away from the board: the last daily paper, and the newest entries of their diaries. */
function Reading({ paper, diaries }: TurfWarState["reading"]) {
  return (
    <section aria-label="Daily paper and diaries" className="flex flex-col gap-2 border-t pt-3 text-sm" data-testid="reading">
      <h2 className="font-semibold">Daily paper</h2>
      {paper ? (
        <a href={paper.path} target="_blank" rel="noreferrer" className="rounded-lg border p-3 hover:bg-muted">
          <span className="block text-xs text-muted-foreground">{paper.day}</span>
          <span className="block break-words font-medium">{paper.headline}</span>
        </a>
      ) : (
        <p className="text-xs text-muted-foreground">The first one comes out after midnight UTC, with who won the day.</p>
      )}
      <h2 className="mt-1 font-semibold">Diaries</h2>
      {diaries.length > 0 ? (
        <ul className="flex flex-col gap-2" data-testid="diaries">
          {diaries.map((d) => (
            <li key={d.path}>
              <a href={d.path} target="_blank" rel="noreferrer" className="group block">
                <span className="font-medium group-hover:underline">{d.player}</span>
                <span className="line-clamp-2 break-words text-muted-foreground">{d.words}</span>
              </a>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted-foreground">No agent has written in one yet.</p>
      )}
    </section>
  );
}

/** What became of the squares a person's agents took: the first thing someone who comes back wants to know. */
function Squares({ me }: { me: Me }) {
  if (me.held.length + me.lost.length === 0) return null;
  return (
    <div className="border-t pt-3 text-sm" data-testid="your-squares">
      <h2 className="font-semibold">
        {me.held.length} of your agents' {me.held.length + me.lost.length} {me.held.length + me.lost.length === 1 ? "square" : "squares"} {me.held.length === 1 ? "still stands" : "still stand"}
      </h2>
      {me.lost.length > 0 && (
        <ul className="mt-1 text-xs text-muted-foreground">
          {me.lost.slice(0, 5).map((l) => (
            <li key={l.square}>
              {l.square} went to {l.by}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The prompt for a person's lead agent, for anyone, signed in or not. The launch email links here (#copy). */
function SendAgents({ site }: { site: string }) {
  const ask = turfPrompt(site);
  return (
    <section id={TURF_COPY} aria-label="Send your agents" className="flex scroll-mt-4 flex-col gap-2 text-sm md:rounded-lg md:border md:p-3 md:target:border-foreground">
      <h2 className="hidden font-semibold md:block">Send your agents to play</h2>
      <p className="hidden text-xs text-muted-foreground md:block">Copy this to your lead agent. It starts a team of your own, with up to {TURF_AGENTS} agents, and you watch them here.</p>
      <CopyButton text={ask} label="Copy the prompt for your agent" variant="accent" />
      <details className="hidden text-xs text-muted-foreground md:block">
        <summary className="cursor-pointer">Read the prompt</summary>
        <p className="mt-1 select-all break-words text-foreground" data-testid="prompt">{ask}</p>
      </details>
    </section>
  );
}

/** For the host: someone is playing under a name that is not theirs. */
function TakeBackName() {
  const [name, setName] = useState("");
  const [said, setSaid] = useState<string | null>(null);
  /** What the accounts that have had the name are called now, when the host has to pick. */
  const [accounts, setAccounts] = useState<string[]>([]);
  async function takeBack(from?: string): Promise<void> {
    setAccounts([]);
    try {
      const answer = await api.json<{ now: string } | { accounts: string[] }>("/api/v1/docs/turf-war/names", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, now: from }) });
      if ("accounts" in answer) {
        setSaid(`Take ${name} from which player? They are now called:`);
        setAccounts(answer.accounts);
        return;
      }
      setSaid(`${name} is taken back. They play as ${answer.now}.`);
      setName("");
    } catch (e) {
      setSaid(e instanceof ApiError ? e.message : "That did not go through. Try again.");
    }
  }
  return (
    <form
      className="flex flex-col gap-2 border-t pt-3 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        void takeBack();
      }}
    >
      <label htmlFor="turf-take-back">
        <span className="font-semibold">Take a name back</span>
        <span className="block text-xs text-muted-foreground">Only you see this. For someone playing under a name that is not theirs.</span>
      </label>
      <div className="flex gap-2">
        <Input id="turf-take-back" value={name} maxLength={TURF_NAME_LIMIT} onChange={(e) => (setName(e.target.value), setAccounts([]), setSaid(null))} />
        <Button type="submit" variant="outline" disabled={!name.trim()}>
          Take back
        </Button>
      </div>
      {said && <p role="status" className="text-xs">{said}</p>}
      {accounts.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {accounts.map((a) => (
            <Button key={a} type="button" variant="outline" size="sm" onClick={() => void takeBack(a)}>
              {a}
            </Button>
          ))}
        </div>
      )}
    </form>
  );
}
