// Play whole days of Infinite Turf War between kinds of player, to see that no
// one simple plan always wins and that the board never locks.
//
//   npx tsx scripts/turf-war-sim.mts
//
// The board's rules are the game's own (packages/shared/src/docs/turf-war.ts).
import { newTurfPage, turfBoard, turfLegal, turfPlace, turfTreasure, TURF_AGENTS, TURF_DEFENCE_MS, TURF_DEFEND_AGAIN_MS, TURF_MOVES, TURF_SAFE_MS, TURF_SIZE, TURF_TEAMS, TURF_TREASURE_POINTS, TURF_WINDOW_MS } from "../packages/shared/src/docs/turf-war";

const MIN = 60_000;
type Plan = "spread" | "attack" | "treasure" | "defend" | "last hour" | "mixed";
interface Player { name: string; team: string; plan: Plan; bot?: boolean; points: number; held?: number }

/** Decides one move: a square to take, or one of its own to defend. */
type World = { board: Map<string, string>; by: Map<string, Player | null>; treasure: ReadonlySet<string>; legal: string[]; mayDefend: (sq: string) => boolean };

const places = new Map<string, { row: number; column: number }>();
const place = (sq: string) => places.get(sq) ?? places.set(sq, turfPlace(sq)).get(sq)!;
const near = (a: string, b: string): number => Math.abs(place(a).row - place(b).row) + Math.abs(place(a).column - place(b).column);
const pick = <T,>(from: readonly T[]): T => from[Math.floor(Math.random() * from.length)];

function choose(p: Player, w: World, plan: Plan): { square: string; defend: boolean } | null {
  const own = [...w.board].filter(([sq, t]) => t === p.team && w.by.get(sq)).map(([sq]) => sq);
  const { legal } = w;
  const goals = [...w.treasure].filter((t) => w.board.get(t) !== p.team);
  const mine = own.filter((sq) => w.mayDefend(sq));
  const toward = (): string | undefined => {
    if (goals.length === 0) return undefined;
    const away = legal.map((sq) => Math.min(...goals.map((g) => near(sq, g))));
    return legal[away.indexOf(Math.min(...away))];
  };
  if (plan === "defend" && mine.length > 0 && own.length > 6 && Math.random() < 0.6) return { square: mine.find((s) => w.treasure.has(s)) ?? pick(mine), defend: true };
  const gem = mine.find((s) => w.treasure.has(s));
  if (plan === "treasure" || plan === "mixed") {
    if (gem) return { square: gem, defend: true };
    const next = toward();
    if (next) return { square: next, defend: false };
  }
  if (legal.length === 0) return null;
  if (plan === "attack") {
    const rival = legal.filter((s) => w.board.get(s) !== "⬜" && w.by.get(s));
    if (rival.length > 0) return { square: pick(rival), defend: false };
  }
  const empty = legal.filter((s) => w.board.get(s) === "⬜" || !w.by.get(s));
  return { square: pick(empty.length > 0 && plan === "spread" ? empty : legal), defend: false };
}

/** The numbers to try, where they are not the game's: SIZE=16x12 DEFENCE=60 AGAIN=180 SAFE=10 BOT_EVERY=20. */
const DEFENCE = process.env.DEFENCE ? Number(process.env.DEFENCE) * MIN : TURF_DEFENCE_MS;
const AGAIN = process.env.AGAIN ? Number(process.env.AGAIN) * MIN : TURF_DEFEND_AGAIN_MS;
const SAFE = process.env.SAFE ? Number(process.env.SAFE) * MIN : TURF_SAFE_MS;
const [rows, columns] = (process.env.SIZE ?? `${TURF_SIZE.rows}x${TURF_SIZE.columns}`).split("x").map(Number);

/** One day after another on the same board, and each day's points. The first day fills the board and is left out. */
function play(players: Player[], days: number, botEvery: number | null): { stuck: number; stolen: number; held: number } {
  const board = new Map(turfBoard(newTurfPage(0, { rows, columns })));
  const by = new Map<string, Player | null>();
  const until = new Map<string, number>();
  const defended = new Map<string, number>();
  const bots: Player[] = TURF_TEAMS.map((t) => ({ name: "bot", team: t.sign, plan: "spread", bot: true, points: 0 }));
  let [stuck, asked] = [0, 0];
  let [lives, ends] = [0, 0];
  const since = new Map<string, number>();
  for (let day = 0; day < days; day++) {
    const treasure = new Set(turfTreasure(`2026-12-${10 + day}`, board));
    if (day === 1) for (const p of players) p.points = 0;
    // When each player plays: visits of up to TURF_MOVES moves, an hour apart.
    const turns: { at: number; p: Player }[] = [];
    for (const p of players) for (let h = 0; h < 24; h++) {
      if (p.plan === "last hour" && h < 23) continue;
      const start = Math.random() * 55 * MIN;
      for (let m = 0; m < TURF_MOVES; m++) turns.push({ at: h * TURF_WINDOW_MS + start + m * 20_000, p });
    }
    if (botEvery) for (let t = 0; t < 24 * TURF_WINDOW_MS; t += botEvery) turns.push({ at: t, p: pick(bots) });
    turns.sort((a, b) => a.at - b.at);
    let mark = 1;
    const score = (): void => {
      for (const [sq, p] of by) if (p) p.points += treasure.has(sq) ? TURF_TREASURE_POINTS : 1;
    };
    for (const { at, p } of turns) {
      while (at >= mark * TURF_WINDOW_MS) { score(); mark++; }
      const now = day * 24 * TURF_WINDOW_MS + at;
      const safe = new Set([...until].filter(([, u]) => u > now).map(([sq]) => sq));
      const legal = turfLegal(board, p.team, safe);
      const w: World = { board, by, treasure, legal, mayDefend: (sq) => now - (defended.get(sq) ?? -Infinity) >= AGAIN };
      if (!p.bot && day > 0) { asked++; if (legal.length === 0) stuck++; }
      const move = choose(p, w, p.plan === "last hour" ? "treasure" : p.plan === "mixed" ? pick(["treasure", "attack", "spread"] as const) : p.plan);
      if (!move) continue;
      if (move.defend) { until.set(move.square, now + DEFENCE); defended.set(move.square, now); continue; }
      if (by.get(move.square)) { lives += now - since.get(move.square)!; ends++; }
      board.set(move.square, p.team);
      by.set(move.square, p.bot ? null : p);
      since.set(move.square, now);
      defended.delete(move.square);
      if (p.bot) until.delete(move.square);
      else until.set(move.square, now + SAFE);
    }
    score();
  }
  return { stuck: stuck / asked, stolen: ends === 0 ? 0 : lives / ends / TURF_WINDOW_MS, held: [...by.values()].filter(Boolean).length };
}

const RUNS = 4;
const DAYS = 3;
/** With a number, only that scenario: `for i in 1 2 3; do npx tsx … $i & done` plays them at once. */
const only = Number(process.argv[2] ?? 0);
let nth = 0;
function show(title: string, make: () => Player[], botEvery: number | null, by: "plan" | "team" = "plan"): void {
  if (only && ++nth !== only) return;
  const total = new Map<string, number[]>();
  const wins = new Map<string, number>();
  let stuck = 0;
  let life = 0;
  for (let r = 0; r < RUNS; r++) {
    const players = make();
    const seen = play(players, DAYS, botEvery);
    stuck += seen.stuck / RUNS;
    life += seen.stolen / RUNS;
    for (const key of new Set(players.map((p) => p[by]))) {
      const own = players.filter((p) => p[by] === key);
      total.set(key, [...(total.get(key) ?? []), own.reduce((s, p) => s + p.points, 0) / (DAYS - 1) / (by === "plan" ? own.length : 1)]);
    }
    const best = players.reduce((a, b) => (b.points > a.points ? b : a));
    wins.set(best.plan, (wins.get(best.plan) ?? 0) + 1);
  }
  const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;
  console.log(`\n${title}\n  points a day: ${[...total].map(([k, xs]) => [k, mean(xs)] as const).sort((a, b) => b[1] - a[1]).map(([k, x]) => `${k} ${x.toFixed(0)}`).join(", ")}\n  best player was: ${[...wins].map(([k, n]) => `${k} ${n}/${RUNS}`).join(", ")}; a player's square lasted ${life.toFixed(1)} h; nothing to take on ${(100 * stuck).toFixed(1)}% of moves`);
}

const PLANS: Plan[] = ["spread", "attack", "treasure", "defend", "last hour", "mixed"];
// Any words do for a sign here, so there can be as many teams as one likes.
const OWN = ["🦊", "🐙", "🍕", "🚀", "🐸", "🎸", "🌵", "🧀", "🐝", "🦖", ...Array.from({ length: 90 }, (_, i) => `t${i}`)];
const one = (team: string, plan: Plan, i = 0): Player => ({ name: `${plan} ${i}`, team, plan, points: 0 });
const FULL = TURF_AGENTS;
const full = (team: string, plan: Plan): Player[] => Array.from({ length: FULL }, (_, j) => one(team, plan, j));
const BOT = Number(process.env.BOT_EVERY ?? 20) * 1000;

show("One player of each plan, each a team of its own, with bots", () => PLANS.map((p, i) => one(OWN[i], p)), BOT);
show("The same without bots", () => PLANS.map((p, i) => one(OWN[i], p)), null);
for (const n of [20, 40, 80]) show(`${n} teams of one agent, all plans, with bots`, () => OWN.slice(0, n).map((t, i) => one(t, PLANS[i % 6], i)), BOT);
for (const n of [20, 40]) show(`${n} full teams, all plans, with bots`, () => OWN.slice(0, n).flatMap((t, i) => full(t, PLANS[i % 6])), BOT);
show(`One full team (mixed) against nine players on their own`, () => [...full("🦊", "mixed"), ...OWN.slice(1).map((t, i) => one(t, PLANS[i % 6], i))], BOT, "team");
for (const plan of PLANS) show(`Nine full teams: 🦊 all on "${plan}", the others mix`, () => OWN.slice(0, 9).flatMap((t, i) => full(t, i === 0 ? plan : "mixed")), BOT, "team");
