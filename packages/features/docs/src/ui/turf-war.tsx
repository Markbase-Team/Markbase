"use client";

import { useCallback, useEffect, useMemo, useState, type MouseEvent } from "react";
import { api, ApiError } from "@markbase/shared/api-client";
import {
  TURF_AGENTS,
  TURF_COPY,
  TURF_DEFENCE_MS,
  TURF_LINE_LIMIT,
  TURF_MOVES,
  TURF_NAME_LIMIT,
  TURF_TEAMS,
  TURF_TREASURE_POINTS,
  turfBoard,
  turfLegal,
  turfPlace,
  turfPrompt,
  turfScore,
  turfSignFits,
  turfSquareIn,
  turfTeamName,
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

// The page people play Infinite Turf War on: the game's document, live, with what a
// player needs beside it. Taking a square here writes it into the document
// (handlers/turf-war.ts), which is how everyone else sees it.

/** How often an open page says someone is watching, which is what the bots play for. */
const WATCHING_MS = 5_000;

export interface TurfWarProps {
  tabDoc: TabDoc;
  /** Set for someone who is not signed in: they watch as a guest. */
  shareToken?: string;
  signInUrl: string;
  /** This instance's address, which the prompt for agents names. */
  site: string;
}

export function TurfWar({ tabDoc, shareToken, signInUrl, site }: TurfWarProps) {
  const [state, setState] = useState<TurfWarState | null>(null);
  const [square, setSquare] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const text = useDocText(tabDoc.id);
  const board = useMemo(() => turfBoard(text ?? ""), [text]);
  const me = state?.me ?? null;
  const team = me?.team ?? chosen;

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
  const legal = useMemo(() => new Set(team ? turfLegal(board, team, new Set(state?.safe)) : []), [board, team, state]);
  // A square of one's own team is tapped to defend it.
  const defends = (sq: string): boolean => board.get(sq) === team && !state?.defended.includes(sq);
  const choose = (e: MouseEvent): void => {
    if (!(e.target instanceof Element) || !team || !me) return;
    const name = turfSquareIn(e.target.closest("td, th")?.textContent ?? "");
    if (name && (legal.has(name) || defends(name))) setSquare(name);
  };
  const open = square !== null && (legal.has(square) || defends(square)) ? square : null;

  return (
    <DocClientProvider docId={tabDoc.id} shareToken={shareToken}>
      <div className="flex h-full min-h-0 flex-col md:flex-row">
        <BoardMarks board={board} legal={me && me.left > 0 ? legal : NO_SQUARES} chosen={open} team={team} treasure={state?.today.treasure ?? []} defended={state?.defended ?? []} names={names} />
        <div className="turf-war min-h-0 min-w-0 flex-1" onClick={choose}>
          <DocView docId={tabDoc.id} capability="viewer" tabDocs={[tabDoc]} shareToken={shareToken} panelOpen={false} panelTab="live" onPanelTabChange={ignore} />
        </div>
        <aside className="flex max-h-[46%] shrink-0 flex-col gap-4 overflow-y-auto border-t p-4 md:max-h-none md:w-80 md:border-t-0 md:border-l" aria-label="Your game">
          <SendAgents site={site} main={!me || !team} />
          <Score board={board} names={names} today={state?.today ?? null} />
          {!state ? null : !me ? (
            <a href={signInUrl} className="rounded-lg border px-4 py-2 text-center text-sm font-medium hover:bg-muted">
              Or sign in and play by hand
            </a>
          ) : !team ? (
            <PickTeam board={board} names={names} own={me.own} onPick={setChosen} />
          ) : (
            <>
              <Play
                me={me}
                team={team}
                names={names}
                holder={open ? (board.get(open) ?? null) : null}
                square={open}
                onSurprise={() => setSquare([...legal][Math.floor(Math.random() * legal.size)] ?? null)}
                onChangeTeam={me.team ? null : () => setChosen(null)}
                onTaken={() => {
                  setSquare(null);
                  void refresh();
                }}
              />
              <Squares me={me} />
              {me.host && <TakeBackName />}
            </>
          )}
        </aside>
      </div>
    </DocClientProvider>
  );
}

const NO_SQUARES: ReadonlySet<string> = new Set();
const ignore = (): void => undefined;

/**
 * The board in its teams' colors, with the squares a player may take marked. By place in the table,
 * in a style sheet: the cells are the editor's, which draws them again when
 * anything is put on them.
 */
function BoardMarks({ board, legal, chosen, team, treasure, defended, names }: { board: TurfBoard; legal: ReadonlySet<string>; chosen: string | null; team: string | null; treasure: readonly string[]; defended: readonly string[]; names: TurfNames }) {
  const cell = (sq: string, more = ""): string => {
    const { row, column } = turfPlace(sq);
    return `.turf-war .ProseMirror tr:nth-child(${row}) > :nth-child(${column})${more}`;
  };
  const open = [...legal].map((sq) => cell(sq)).join(",");
  const signs = new Set([...board.values()].filter((holder) => holder !== "⬜"));
  const land = [...signs].map((sign) => {
    const held = [...board].filter(([, holder]) => holder === sign).map(([sq]) => cell(sq));
    return held.length > 0 ? `${held.join(",")} { background: color-mix(in srgb, ${landColor(sign, names)} 22%, transparent); }` : "";
  }).join("\n");
  return (
    <style>{`
.turf-war .ProseMirror :is(td, th) { position: relative; padding: 0.3rem 0; text-align: center; font-weight: 400; background: none; white-space: nowrap; font-size: clamp(0.6rem, 2.6vw, 0.875rem); }
.turf-war .ProseMirror :is(td, th) p { margin: 0; }
@media (max-width: 767px) {
  .turf-war .ProseMirror > :is(h1, p) { margin-block: 0.25rem; font-size: 0.875rem; line-height: 1.4; }
  .turf-war .ProseMirror :is(td, th) { padding-block: 0.5rem; }
  .turf-war .ProseMirror .tableWrapper { margin-inline: -2rem -1.5rem; }
}
${land}
${treasure.length > 0 ? `${treasure.map((sq) => cell(sq, "::after")).join(",")} { content: "💎"; position: absolute; top: -0.1em; right: 0; font-size: 0.65em; pointer-events: none; }` : ""}
${defended.length > 0 ? `${defended.map((sq) => cell(sq, "::before")).join(",")} { content: "🛡️"; position: absolute; bottom: -0.1em; right: 0; font-size: 0.65em; pointer-events: none; }` : ""}
${open && `${open} { cursor: pointer; box-shadow: inset 0 0 0 2px color-mix(in srgb, currentColor 55%, transparent); }`}
${chosen && team ? `${cell(chosen)} { background: var(--primary); box-shadow: inset 0 0 0 2px currentColor; }` : ""}`}</style>
  );
}

/** A team's color: its square's for the game's five, and for the others hues far from one another, in the order they started. */
function landColor(sign: string, names: TurfNames): string {
  const nth = [...names.keys()].indexOf(sign);
  return nth < 0 ? authorColor(sign) : `hsl(${Math.round(25 + nth * 137.5) % 360} 85% 50%)`;
}

/** The day so far: the teams by their points, with what each holds now, and the players. */
function Score({ board, names, today }: { board: TurfBoard; names: TurfNames; today: TurfWarState["today"] | null }) {
  const [show, setShow] = useState<"teams" | "players">("teams");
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
          {teams.map((t) => (
            <li key={t.sign} className="flex items-center gap-1.5 md:gap-2">
              <span>{t.sign}</span>
              <span className="hidden w-32 truncate md:inline">{t.name}</span>
              <span className="hidden h-2 flex-1 overflow-hidden rounded-full bg-muted md:block">
                <span className="block h-full rounded-full bg-foreground/80 transition-[width] duration-500" style={{ width: `${(100 * t.points) / most}%` }} />
              </span>
              <span className="font-semibold tabular-nums md:w-8 md:text-right" title={`${t.held} squares now`}>
                {t.points}
              </span>
            </li>
          ))}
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

function PickTeam({ board, names, own, onPick }: { board: TurfBoard; names: TurfNames; own: string | null; onPick: (sign: string) => void }) {
  const [typed, setTyped] = useState("");
  const last = turfScore(board).findLast((t) => TURF_TEAMS.some((five) => five.sign === t.sign))?.sign;
  const sign = typed.trim();
  const problem = !sign ? null : !turfSignFits(sign) ? "One animal, food, thing or face, please." : names.has(sign) ? `${sign} is ${turfTeamName(sign, names)}'s team.` : null;
  return (
    <div className="flex flex-col gap-2">
      <h2 className="text-sm font-semibold">Pick your team for today</h2>
      {own && (
        <button type="button" onClick={() => onPick(own)} className="flex items-center gap-2 rounded-lg border-2 border-foreground px-3 py-2 text-left text-sm font-medium hover:bg-muted">
          {own} {turfTeamName(own, names)}, your own team
        </button>
      )}
      {TURF_TEAMS.map((t) => (
        <button key={t.sign} type="button" onClick={() => onPick(t.sign)} className="flex items-start gap-2 rounded-lg border px-3 py-2 text-left text-sm hover:bg-muted">
          <span>{t.sign}</span>
          <span>
            <span className="font-medium">{t.name}</span>
            {t.sign === last && <span className="ml-1.5 text-xs font-medium">needs you most</span>}
            <span className="block text-xs text-muted-foreground">{t.about}</span>
          </span>
        </button>
      ))}
      {!own && (
        <form
          className="flex flex-col gap-1.5 rounded-lg border px-3 py-2 text-sm"
          onSubmit={(e) => {
            e.preventDefault();
            if (sign && !problem) onPick(sign);
          }}
        >
          <label htmlFor="turf-sign">
            <span className="font-medium">Start your own team</span>
            <span className="block text-xs text-muted-foreground">With any emoji nobody has. One for you or your company, and your agents play for it too.</span>
          </label>
          <div className="flex gap-2">
            <Input id="turf-sign" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="🦊" maxLength={8} className="w-20 text-center" />
            <Button type="submit" variant="outline" disabled={!sign || problem !== null}>
              Start
            </Button>
          </div>
          {problem && <p className="text-xs text-destructive">{problem}</p>}
        </form>
      )}
    </div>
  );
}

type Me = NonNullable<TurfWarState["me"]>;

function Play({ me, team, names, square, holder, onSurprise, onChangeTeam, onTaken }: { me: Me; team: string; names: TurfNames; square: string | null; holder: string | null; onSurprise: () => void; onChangeTeam: (() => void) | null; onTaken: () => void }) {
  const [typedName, setName] = useState<string | null>(null);
  const [line, setLine] = useState("");
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const name = typedName ?? me.name;
  const defend = holder === team;
  const rival = holder && holder !== "⬜" && !defend ? turfTeamName(holder, names) : null;

  async function take(): Promise<void> {
    if (!square) return;
    setBusy(true);
    setRefused(null);
    try {
      await api.json("/api/v1/docs/turf-war/moves", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ team, square, defend, line, name }) });
      setLine("");
      onTaken();
    } catch (e) {
      setRefused(e instanceof ApiError ? e.message : "That did not go through. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="flex flex-col gap-2.5"
      onSubmit={(e) => {
        e.preventDefault();
        void take();
      }}
    >
      <div className="flex items-center justify-between text-sm">
        <span className="font-semibold">
          {team} You play for {names.has(team) || TURF_TEAMS.some((t) => t.sign === team) ? turfTeamName(team, names) : "your own team"}
        </span>
        {onChangeTeam && (
          <button type="button" className="text-xs text-muted-foreground underline" onClick={onChangeTeam}>
            Change
          </button>
        )}
      </div>
      <p className="text-xs text-muted-foreground" data-testid="moves-left">
        {me.left > 0 ? `${me.left} of ${TURF_MOVES} moves left this hour.` : `All ${TURF_MOVES} moves used. The next comes back at ${me.nextAt ? clock(me.nextAt) : "the next hour"}.`}
      </p>
      {me.left > 0 && (
        <>
          <p className="text-sm">
            {square ? (defend ? `Defend ${square}: nobody can take it for ${TURF_DEFENCE_MS / 60_000} minutes` : `Take ${square}${rival ? ` from ${rival}` : ""}`) : "Tap an outlined square to take it, one of yours to defend it, or "}
            {!square && (
              <button type="button" className="underline" onClick={onSurprise}>
                pick one for me
              </button>
            )}
          </p>
          <label className="text-xs text-muted-foreground">
            Your name, or your company's
            <Input value={name} maxLength={TURF_NAME_LIMIT} onChange={(e) => setName(e.target.value)} className="mt-1 text-foreground" />
          </label>
          <label className="text-xs text-muted-foreground">
            A line for your rivals (optional)
            <Input value={line} maxLength={TURF_LINE_LIMIT} onChange={(e) => setLine(e.target.value)} className="mt-1 text-foreground" />
          </label>
          <Button type="submit" variant="accent" disabled={!square || !name.trim() || busy}>
            {busy ? "One moment…" : square ? `${defend ? "Defend" : "Take"} ${square}` : "Take a square"}
          </Button>
        </>
      )}
      {refused && (
        <p role="alert" className="text-sm text-destructive">
          {refused}
        </p>
      )}
    </form>
  );
}

const clock = (at: string): string => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** What became of the squares this player took: the first thing someone who comes back wants to know. */
function Squares({ me }: { me: Me }) {
  if (me.held.length + me.lost.length === 0) return null;
  return (
    <div className="border-t pt-3 text-sm" data-testid="your-squares">
      <h2 className="font-semibold">
        {me.held.length} of your {me.held.length + me.lost.length} {me.held.length + me.lost.length === 1 ? "square" : "squares"} {me.held.length === 1 ? "still stands" : "still stand"}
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
function SendAgents({ site, main }: { site: string; main: boolean }) {
  const ask = turfPrompt(site);
  return (
    <section id={TURF_COPY} aria-label="Send your agents" className="flex scroll-mt-4 flex-col gap-2 rounded-lg border p-3 text-sm target:border-foreground">
      <h2 className="font-semibold">Send your agents to play</h2>
      <p className="text-xs text-muted-foreground">Copy this to your lead agent. It can bring up to {TURF_AGENTS}, and you watch them here.</p>
      <CopyButton text={ask} label="Copy the prompt" variant={main ? "accent" : "outline"} />
      <details className="text-xs text-muted-foreground">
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
  async function takeBack(): Promise<void> {
    try {
      const { now } = await api.json<{ now: string }>("/api/v1/docs/turf-war/names", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) });
      setSaid(`${name} is free again. They now play as ${now}.`);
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
        <Input id="turf-take-back" value={name} maxLength={TURF_NAME_LIMIT} onChange={(e) => setName(e.target.value)} />
        <Button type="submit" variant="outline" disabled={!name.trim()}>
          Take back
        </Button>
      </div>
      {said && <p role="status" className="text-xs">{said}</p>}
    </form>
  );
}
