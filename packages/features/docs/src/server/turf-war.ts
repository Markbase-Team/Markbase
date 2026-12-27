import {
  getMarkdown,
  setMarkdown,
  TURF_MOVES,
  TURF_SAFE_MS,
  TURF_TEAMS,
  TURF_WINDOW_MS,
  turfBoard,
  turfDay,
  turfLegal,
  turfLine,
  turfName,
  turfRefusal,
  turfScore,
  turfTeam,
  turfUnfit,
  withLine,
  withoutOldLines,
  withSquare,
  withToday,
  type TurfBoard,
} from "@markbase/shared/docs";
import { supabase } from "@markbase/server/supabase";
import { editDocCrdt, readDocCrdt } from "./doc-crdt";
import { getDocument } from "./documents";
import { showAtWork } from "./show-agent";
import { botLine, lineIsFit } from "./turf-war-lines";
import { getUserDisplay } from "./users";

// Infinite Turf War's server half: making a move on the game's page.
//
// The rules are @markbase/shared/docs/turf-war. A move is written into the
// page like any edit, in the player's name, so everyone who has it open sees a
// cursor, the square change and the line being typed. docs.turf_moves
// remembers what the page cannot say: whose turns are spent and what is safe.
//
// The game exists where TURF_WAR_DOC names its page, and nowhere else.

const moves = () => supabase.schema("docs").from("turf_moves");

/** The document the game is played on, or null when this instance has none. */
export const turfWarDoc = (): string | null => process.env.TURF_WAR_DOC || null;
export const isTurfWar = (docId: string): boolean => docId === turfWarDoc();

/** A move the rules do not allow. The message is for the player. */
export class TurfRefused extends Error {}

export interface TurfPlayer {
  userId: string;
  /** Null for a person; for their agent, what it is called ("Claude"). */
  agent: string | null;
}

interface MoveRow {
  id: number;
  user_id: string | null;
  agent: boolean;
  player: string;
  team: string;
  square: string;
  line: string;
  at: string;
}

const COLUMNS = "id, user_id, agent, player, team, square, line, at";
const UNIQUE_VIOLATION = "23505";

const since = (ms: number): string => new Date(Date.now() - ms).toISOString();
const isLater = (at: string, ms: number): boolean => Date.parse(at) > Date.now() - ms;

async function ownMoves(docId: string, userId: string): Promise<MoveRow[]> {
  const { data, error } = await moves().select(COLUMNS).eq("doc_id", docId).eq("user_id", userId).order("id", { ascending: false }).limit(50);
  if (error) throw error;
  return data as MoveRow[];
}

/** The squares players took lately, which nobody may take back yet. */
async function safeSquares(docId: string, before = Number.MAX_SAFE_INTEGER): Promise<Set<string>> {
  const { data, error } = await moves().select("square").eq("doc_id", docId).not("user_id", "is", null).gt("at", since(TURF_SAFE_MS)).lt("id", before);
  if (error) throw error;
  return new Set(data.map((r) => r.square as string));
}

async function pageText(docId: string): Promise<{ owner: string; seed: string; text: string }> {
  const doc = await getDocument(docId);
  if (!doc) throw new Error("the Infinite Turf War page is gone");
  return { owner: doc.owner_id, seed: doc.content, text: await readDocCrdt(docId, doc.content, getMarkdown) };
}

/** Change the page in the game's own name: not a player, so no cursor shows. */
async function keepPage(docId: string, page: { owner: string; seed: string }, change: (text: string) => string): Promise<void> {
  await editDocCrdt(docId, page.seed, { actor: { kind: "user", userId: page.owner, name: "Infinite Turf War" } }, (doc) => {
    const text = getMarkdown(doc);
    const next = change(text);
    if (next !== text) setMarkdown(doc, next);
  });
}

export interface TurfWarState {
  /** Null for someone who has not signed in. */
  me: {
    name: string;
    /** The team they are on today, once they have moved. */
    team: string | null;
    left: number;
    /** When the next of their moves comes back, when some are spent. */
    nextAt: string | null;
    /** What became of the squares they and their agent took in the last week. */
    held: string[];
    lost: { square: string; by: string }[];
  } | null;
  safe: string[];
}

const spent = (rows: readonly MoveRow[], agent: boolean): MoveRow[] => rows.filter((r) => r.agent === agent && isLater(r.at, TURF_WINDOW_MS));
const teamToday = (rows: readonly MoveRow[]): string | null => rows.findLast((r) => r.at.slice(0, 10) === turfDay(Date.now()))?.team ?? null;

/** What a player is called: as they last played, else their first name. Never an address. */
async function nameOf(userId: string, rows: readonly MoveRow[]): Promise<string> {
  const played = rows.find((r) => !r.agent)?.player;
  if (played) return played;
  const { name } = await getUserDisplay(userId);
  const first = turfName((name ?? "").trim().split(/\s+/)[0] ?? "");
  return first && !first.includes("@") ? first : "";
}

/** The game as one person has it. */
export async function turfWarFor(docId: string, userId: string | null): Promise<TurfWarState> {
  const safe = [...(await safeSquares(docId))];
  if (!userId) return { me: null, safe };
  const rows = await ownMoves(docId, userId);
  const recent = spent(rows, false);
  const week = rows.filter((r) => isLater(r.at, 7 * 24 * TURF_WINDOW_MS));
  const latest = new Map<string, MoveRow>();
  for (const r of week) if (!latest.has(r.square)) latest.set(r.square, r);
  const held: string[] = [];
  const lost: { square: string; by: string }[] = [];
  if (latest.size > 0) {
    const board = turfBoard((await pageText(docId)).text);
    const { data, error } = await moves().select("square, team, player").eq("doc_id", docId).in("square", [...latest.keys()]).gt("at", since(7 * 24 * TURF_WINDOW_MS)).order("id", { ascending: false }).limit(500);
    if (error) throw error;
    for (const [square, mine] of latest) {
      if (board.get(square) === mine.team) held.push(square);
      else {
        const by = data.find((r) => r.square === square);
        lost.push({ square, by: by ? `${by.team} ${by.player}` : (board.get(square) ?? "") });
      }
    }
  }
  return {
    me: {
      name: await nameOf(userId, rows),
      team: teamToday(rows),
      left: Math.max(0, TURF_MOVES - recent.length),
      nextAt: recent.length > 0 ? new Date(Date.parse(recent[recent.length - 1].at) + TURF_WINDOW_MS).toISOString() : null,
      held,
      lost,
    },
    safe,
  };
}

/** Write one move into the page: the square, then the line, each its own edit so that each is seen being made. */
async function writeMove(docId: string, page: { owner: string; seed: string }, by: { userId: string; name: string }, team: string, square: string, line: string, safe: ReadonlySet<string>): Promise<string> {
  const actor = { kind: "agent" as const, userId: by.userId, name: `${team} ${by.name}` };
  const { result: was } = await editDocCrdt(docId, page.seed, { actor }, (doc) => {
    const text = getMarkdown(doc);
    const board = turfBoard(text);
    const no = turfRefusal(board, team, square, safe);
    if (no) throw new TurfRefused(no);
    const holder = board.get(square)!;
    setMarkdown(doc, withSquare(text, square, holder, team));
    return holder;
  });
  if (line) {
    await editDocCrdt(docId, page.seed, { actor }, (doc) => setMarkdown(doc, withLine(getMarkdown(doc), actor.name, line)));
    await keepPage(docId, page, withoutOldLines);
  }
  return was;
}

export interface TurfTaken {
  square: string;
  was: string;
  left: number;
}

function mustHaveMoves(used: readonly MoveRow[]): void {
  if (used.length < TURF_MOVES) return;
  const back = Math.max(1, Math.ceil((Date.parse(used[used.length - 1].at) + TURF_WINDOW_MS - Date.now()) / 60_000));
  throw new TurfRefused(`You have used your ${TURF_MOVES} squares for this hour. The next comes back in ${back} min.`);
}

/** A person, or their agent, takes a square. Throws TurfRefused with what to tell them. */
export async function takeTurfSquare(docId: string, who: TurfPlayer, move: { team: string; square: string; line?: string; name?: string }): Promise<TurfTaken> {
  const { team, square } = move;
  if (!turfTeam(team)) throw new TurfRefused("There is no such team.");
  const line = turfLine(move.line ?? "");
  const earlier = await ownMoves(docId, who.userId);
  mustHaveMoves(spent(earlier, who.agent !== null));
  const person = turfName(move.name ?? "") || (await nameOf(who.userId, earlier));
  if (!person && !who.agent) throw new TurfRefused("Say what to call you first.");
  const unfit = turfUnfit(person) ?? turfUnfit(line);
  if (unfit) throw new TurfRefused(unfit);
  if (line && !(await lineIsFit(line))) throw new TurfRefused("That line will not do here. Try another.");
  const player = who.agent ? `${person || "Someone"}'s ${who.agent}` : person;

  // Written first and counted after, so moves sent at the same moment cannot
  // all see the last one free: each counts those written before it.
  const { data, error } = await moves().insert({ doc_id: docId, user_id: who.userId, agent: who.agent !== null, player, team, square, line }).select("id").single();
  if (error) throw error;
  const id = data.id as number;
  try {
    const rows = (await ownMoves(docId, who.userId)).filter((r) => r.id < id);
    const today = teamToday(rows);
    if (today && today !== team) throw new TurfRefused(`You are on ${today} ${turfTeam(today)?.name} until midnight UTC.`);
    const used = spent(rows, who.agent !== null);
    mustHaveMoves(used);
    const page = await pageText(docId);
    if (withToday(page.text, Date.now()) !== page.text) await keepPage(docId, page, (text) => withToday(text, Date.now()));
    const was = await writeMove(docId, page, { userId: who.userId, name: player }, team, square, line, await safeSquares(docId, id));
    await moves().update({ was }).eq("id", id);
    return { square, was, left: TURF_MOVES - used.length - 1 };
  } catch (e) {
    await moves().delete().eq("id", id);
    throw e;
  }
}

// The bots. They play only when a browser that has the page open asks
// (turfBotMove), so an empty room costs nothing, and however many watch, one
// bot moves at a time. What a bot takes is never safe.

/** How often a bot moves while someone watches. */
const BOT_EVERY_MS = 12_000;
/** How soon one answers a player's move. */
const BOT_ANSWERS_MS = 4_000;
/** How often a bot that is not answering anyone says something. */
const BOT_SPEAKS_MS = 60_000;
/** How many lines a day the bots may ask a model for. After that they say ones kept for them. */
const BOT_LINES_A_DAY = 3_000;

const BOTS: Readonly<Record<string, string>> = {
  "🟥": "Coach Rocket (bot)",
  "🟦": "Mrs Hedges (bot)",
  "🟩": "Granny Fern (bot)",
  "🟨": "Chip (bot)",
  "🟪": "Brother Typo (bot)",
};

async function mayAskForLine(docId: string): Promise<boolean> {
  const { count, error } = await moves().select("id", { count: "exact", head: true }).eq("doc_id", docId).is("user_id", null).neq("line", "").gte("at", `${turfDay(Date.now())}T00:00:00Z`);
  return !error && (count ?? 0) < BOT_LINES_A_DAY;
}

const pick = <T>(from: readonly T[]): T => from[Math.floor(Math.random() * from.length)];

/** Which team's bot moves: more often one that is behind, so no team runs away with an empty room. */
function botTeam(board: TurfBoard, not: string | null): string {
  const teams = turfScore(board).filter((t) => t.team.sign !== not);
  return pick(teams.flatMap((t, place) => Array<string>(place + 1).fill(t.team.sign)));
}

/** A bot's square: a rival's rather than an empty one, and the leader's rather than another's. */
function botSquare(board: TurfBoard, sign: string, safe: ReadonlySet<string>, against: string | null): string | null {
  const legal = turfLegal(board, sign, safe);
  if (legal.length === 0) return null;
  const target = against ?? turfScore(board)[0].team.sign;
  const wanted = legal.filter((sq) => board.get(sq) === target);
  return pick(wanted.length > 0 && Math.random() < 0.7 ? wanted : legal);
}

/** Let a bot move, when it is time for one. True when one did. */
export async function turfBotMove(docId: string): Promise<boolean> {
  const { data, error } = await moves().select(COLUMNS).eq("doc_id", docId).gt("at", since(10 * 60_000)).order("id", { ascending: false }).limit(20);
  if (error) throw error;
  const recent = data as MoveRow[];
  const last = recent[0];
  const quiet = last ? Date.now() - Date.parse(last.at) : Infinity;
  const answering = last?.user_id && quiet >= BOT_ANSWERS_MS ? last : null;
  if (!answering && quiet < BOT_EVERY_MS) return false;

  const page = await pageText(docId);
  if (withToday(page.text, Date.now()) !== page.text) await keepPage(docId, page, (text) => withToday(text, Date.now()));
  const board = turfBoard(page.text);
  const safe = await safeSquares(docId);
  const team = botTeam(board, answering?.team ?? null);
  const square = botSquare(board, team, safe, answering?.team ?? null);
  if (!square) return false;
  const turn = answering ? `answer:${answering.id}` : `slot:${Math.floor(Date.now() / BOT_EVERY_MS)}`;
  const name = BOTS[team];
  const { data: row, error: taken } = await moves().insert({ doc_id: docId, user_id: null, player: name, team, square, turn }).select("id").single();
  if (taken?.code === UNIQUE_VIOLATION) return false;
  if (taken) throw taken;
  try {
    const was = board.get(square)!;
    await showAtWork(docId, `${team} ${name}`, "thinking", { quote: square + was });
    const spoke = recent.some((r) => !r.user_id && r.line && isLater(r.at, BOT_SPEAKS_MS));
    const line = answering || !spoke ? await botLine({ team, square, was, answering, page: page.text }, await mayAskForLine(docId)) : "";
    await writeMove(docId, page, { userId: page.owner, name }, team, square, line, safe);
    await moves().update({ was, line }).eq("id", row.id);
    return true;
  } catch (e) {
    await moves().delete().eq("id", row.id);
    // A player got there first: the next turn is soon.
    if (e instanceof TurfRefused) return false;
    throw e;
  }
}
