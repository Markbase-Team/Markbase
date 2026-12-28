import {
  getMarkdown,
  setMarkdown,
  TURF_TREASURE_POINTS,
  TURF_WINDOW_MS,
  turfBoard,
  turfCounted,
  turfDay,
  turfDaysOver,
  turfTeam,
  turfTeamName,
  turfTreasure,
  withDayOver,
  withRules,
  withTally,
  type TurfBoard,
  type TurfNames,
  type TurfTally,
} from "@markbase/shared/docs";
import { supabase } from "@markbase/server/supabase";
import { editDocCrdt } from "./doc-crdt";
import { publishTurfPaper, rereadTurf, turfHost, type GamePage } from "./turf-war-pages";
import { turfTeams } from "./turf-war-names";

// Infinite Turf War's points, and the page kept up with them. Points are
// worked out from the moves (docs.turf_points), so hours and days nobody was
// there for come out right whenever someone next looks.

/** A day's points, with whose each player's are. */
export interface TurfPoints extends TurfTally {
  day: string;
  treasure: string[];
  players: { player: string; points: number; user_id: string; agent_key: string }[];
}

// A move made just before the hour may still be on its way to the board.
const SETTLE_MS = 5_000;
const counted = new Map<string, Promise<TurfPoints>>();

async function countPoints(docId: string, day: string, upto: string, board: TurfBoard, names: TurfNames): Promise<TurfPoints> {
  const treasure = turfTreasure(day, board);
  const { data, error } = await supabase.schema("docs").rpc("turf_points", { game: docId, day, upto, squares: [...board.keys()], treasure, treasure_points: TURF_TREASURE_POINTS });
  if (error) throw error;
  const { teams, players } = data as { teams: { sign: string; points: number }[]; players: TurfPoints["players"] };
  // What an agent took for one of the bots' teams, while that was allowed, is no team's.
  const own = teams.filter((t) => !turfTeam(t.sign));
  return { day, treasure, teams: own.map((t) => ({ ...t, name: turfTeamName(t.sign, names) })), players };
}

/** The points of today as of the last full hour. Counted once an hour in each process. */
export function turfPointsNow(docId: string, board: TurfBoard, names: TurfNames): Promise<TurfPoints> {
  const now = Date.now();
  const hour = new Date(Math.floor((now - SETTLE_MS) / TURF_WINDOW_MS) * TURF_WINDOW_MS).toISOString();
  const key = `${docId} ${hour} ${turfDay(now)}`;
  const known = counted.get(key);
  if (known) return known;
  counted.clear();
  const points = countPoints(docId, turfDay(now), hour, board, names);
  counted.set(key, points);
  points.catch(() => counted.delete(key));
  return points;
}

/** Forget what was counted: a name changed. */
export const recountTurf = (): void => {
  counted.clear();
  kept.clear();
  rereadTurf();
};

/** The hour each game's page was last known to be kept up to, in this process. */
const kept = new Map<string, number>();

/** Bring the page up to the hour: the days that are over won and in the paper, how today stands, and the rules as they are now. */
export async function keepTurfUp(docId: string, load: () => Promise<GamePage & { text: string }>): Promise<void> {
  const now = Date.now() - SETTLE_MS;
  const hour = Math.floor(now / TURF_WINDOW_MS);
  if (kept.get(docId) === hour) return;
  const game = await load();
  if (!turfCounted(game.text, now) || withRules(game.text) !== game.text) {
    const board = turfBoard(game.text);
    const { names } = await turfTeams(docId);
    const over: { tally: TurfPoints; paper: string | undefined }[] = [];
    for (const day of turfDaysOver(game.text, now)) {
      const tally = await countPoints(docId, day, new Date(now).toISOString(), board, names);
      over.push({ tally, paper: await publishTurfPaper(game, day, tally, names) });
    }
    const today = await countPoints(docId, turfDay(now), new Date(now).toISOString(), board, names);
    // Two may get here at once: a day that is on the page is not put there again.
    await editDocCrdt(docId, game.seed, { actor: turfHost(game.owner) }, (doc) => {
      const text = getMarkdown(doc);
      const next = withRules(withTally(over.reduce((t, { tally, paper }) => withDayOver(t, tally.day, tally, paper), text), now, today));
      if (next !== text) setMarkdown(doc, next);
    });
  }
  kept.set(docId, hour);
}
