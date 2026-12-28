import {
  getMarkdown,
  setMarkdown,
  TURF_AGENTS,
  TURF_DEFENCE_MS,
  TURF_DEFEND_AGAIN_MS,
  TURF_MOVES,
  TURF_PLAIN_NAMES,
  TURF_SAFE_MS,
  TURF_TEAMS,
  TURF_WINDOW_MS,
  turfAgent,
  turfBoard,
  turfDone,
  turfDay,
  turfLegal,
  turfLine,
  turfName,
  turfNameKept,
  turfNameKey,
  turfRefusal,
  turfScore,
  turfTeamName,
  turfUnfit,
  withLine,
  withoutOldLines,
  withSquare,
  type TurfBoard,
  type TurfNames,
} from "@markbase/shared/docs";
import { supabase } from "@markbase/server/supabase";
import { editDocCrdt, readDocCrdt } from "./doc-crdt";
import { getDocument } from "./documents";
import { showAtWork } from "./show-agent";
import { keepTurfUp, recountTurf, turfPointsNow, type TurfPoints } from "./turf-war-day";
import { botLine, checkWords } from "./turf-war-lines";
import { finishTakingBack, joinTurfTeam, turfAccountsCalled, turfNameToTakeBack, turfNameWasTakenBack, turfOwnerFor, TurfRefused, turfTeams } from "./turf-war-names";
import { renameOnTurfPages, turfHost, turfReading, writeTurfDiary, type GamePage, type TurfReading } from "./turf-war-pages";

// Infinite Turf War's server half: making a move on the game's page.
//
// The rules are @markbase/shared/docs/turf-war. A move is written into the
// page like any edit, in the player's name, so everyone who has it open sees a
// cursor, the square change and the line being typed. docs.turf_moves
// remembers what the page cannot say: whose turns are spent, what is safe and
// who took each square, which is what the points are counted from
// (turf-war-day.ts). Names and teams are in turf-war-names.ts, diaries and
// papers in turf-war-pages.ts.
//
// The game exists where TURF_WAR_DOC names its page, and nowhere else
// (turf-war-page.ts, which also keeps every other edit off that page).

const db = () => supabase.schema("docs");
const moves = () => db().from("turf_moves");

interface MoveRow {
  id: number;
  user_id: string | null;
  agent: boolean;
  agent_key: string;
  player: string;
  team: string;
  square: string;
  /** Who held it before; null until the move is on the board. */
  was: string | null;
  line: string;
  defend: boolean;
  at: string;
}

const COLUMNS = "id, user_id, agent, agent_key, player, team, square, was, line, defend, at";
const UNIQUE_VIOLATION = "23505";

const since = (ms: number): string => new Date(Date.now() - ms).toISOString();
const isLater = (at: string, ms: number): boolean => Date.parse(at) > Date.now() - ms;

async function ownMoves(docId: string, userId: string): Promise<MoveRow[]> {
  const { data, error } = await moves().select(COLUMNS).eq("doc_id", docId).eq("user_id", userId).order("id", { ascending: false }).limit(50);
  if (error) throw error;
  return data as MoveRow[];
}

/** The squares nobody may take yet: those players took lately, and those they defended. */
async function safeSquares(docId: string, before = Number.MAX_SAFE_INTEGER): Promise<{ safe: Set<string>; defended: Set<string> }> {
  const lately = (defend: boolean, ms: number) =>
    moves().select("square").eq("doc_id", docId).eq("defend", defend).not("user_id", "is", null).gt("at", since(ms)).lt("id", before).order("id", { ascending: false });
  const [taken, defended] = await Promise.all([lately(false, TURF_SAFE_MS), lately(true, TURF_DEFENCE_MS)]);
  if (taken.error) throw taken.error;
  if (defended.error) throw defended.error;
  const held = new Set(defended.data.map((r) => r.square as string));
  return { safe: new Set([...held, ...taken.data.map((r) => r.square as string)]), defended: held };
}

async function gamePage(docId: string): Promise<GamePage & { text: string }> {
  const doc = await getDocument(docId);
  if (!doc) throw new Error("the Infinite Turf War page is gone");
  return { id: docId, owner: doc.owner_id, vault: doc.vault_id, seed: doc.content, text: await readDocCrdt(docId, doc.content, getMarkdown) };
}

export interface TurfWarState {
  /** Null for someone who has not signed in. */
  me: {
    /** What became of the squares their agents took in the last week. */
    held: string[];
    lost: { square: string; by: string }[];
    /** They host the game: the page is theirs. */
    host: boolean;
  } | null;
  defended: string[];
  /** What the teams people started are called. */
  names: [sign: string, name: string][];
  /** Today's points, counted on the hour. */
  today: { treasure: string[]; teams: { sign: string; name: string; points: number }[]; players: { player: string; points: number; mine: boolean }[] };
  /** The newest paper and diary entries. */
  reading: TurfReading;
}

const spent = (rows: readonly MoveRow[], agentKey: string): MoveRow[] => rows.filter((r) => r.agent_key === agentKey && isLater(r.at, TURF_WINDOW_MS));
const teamToday = (rows: readonly MoveRow[]): string | null => rows.findLast((r) => r.at.slice(0, 10) === turfDay(Date.now()))?.team ?? null;

/** How many players the page's leaderboard shows, besides one's own. */
const LEADERS = 10;

function leaders(points: TurfPoints, userId: string | null): TurfWarState["today"] {
  const players = points.players.map((p) => ({ player: p.player, points: p.points, mine: p.user_id === userId }));
  return { treasure: points.treasure, teams: points.teams.slice(0, LEADERS), players: players.filter((p, i) => i < LEADERS || p.mine) };
}

/** The squares a person's agents took in the last week: which still stand, and who has the others. */
async function fates(docId: string, rows: readonly MoveRow[], board: TurfBoard): Promise<{ held: string[]; lost: { square: string; by: string }[] }> {
  const latest = new Map<string, MoveRow>();
  for (const r of rows) if (!r.defend && isLater(r.at, 7 * 24 * TURF_WINDOW_MS) && !latest.has(r.square)) latest.set(r.square, r);
  const held: string[] = [];
  const lost: { square: string; by: string }[] = [];
  if (latest.size === 0) return { held, lost };
  const { data, error } = await moves().select("square, team, player").eq("doc_id", docId).eq("defend", false).in("square", [...latest.keys()]).gt("at", since(7 * 24 * TURF_WINDOW_MS)).order("id", { ascending: false }).limit(500);
  if (error) throw error;
  for (const [square, mine] of latest) {
    if (board.get(square) === mine.team) held.push(square);
    else {
      const by = data.find((r) => r.square === square);
      lost.push({ square, by: by ? `${by.team} ${by.player}` : (board.get(square) ?? "") });
    }
  }
  return { held, lost };
}

/** The game as one person sees it. */
export async function turfWarFor(docId: string, userId: string | null): Promise<TurfWarState> {
  const [{ defended }, page, { names }] = await Promise.all([safeSquares(docId), gamePage(docId), turfTeams(docId)]);
  const board = turfBoard(page.text);
  const [points, reading] = await Promise.all([turfPointsNow(docId, board, names), turfReading(docId, page.text)]);
  const game = { defended: [...defended], names: [...names], today: leaders(points, userId), reading };
  if (!userId) return { me: null, ...game };
  return { me: { ...(await fates(docId, await ownMoves(docId, userId), board)), host: page.owner === userId }, ...game };
}

interface Written {
  team: string;
  square: string;
  defend: boolean;
  line: string;
}

/** Who holds the square a move is for. Throws when the rules do not allow the move. */
function holderFor(board: TurfBoard, { team, square, defend }: Pick<Written, "team" | "square" | "defend">, safe: ReadonlySet<string>, names: TurfNames): string {
  const holder = board.get(square);
  if (defend && holder !== team) throw new TurfRefused(holder ? `${square} is not your team's to defend.` : `There is no square ${square}.`);
  const no = defend ? null : turfRefusal(board, team, square, safe, names);
  if (no) throw new TurfRefused(no);
  return holder!;
}

/** Write one move into the page: the square, then the line, each its own edit so that each is seen being made. */
async function writeMove(page: GamePage, by: { userId: string; name: string }, move: Written, safe: ReadonlySet<string>, names: TurfNames): Promise<string> {
  const { team, square, defend } = move;
  const actor = { kind: "agent" as const, userId: by.userId, name: `${team} ${by.name}` };
  const { result: was } = await editDocCrdt(page.id, page.seed, { actor }, (doc) => {
    const text = getMarkdown(doc);
    const holder = holderFor(turfBoard(text), move, safe, names);
    if (!defend) setMarkdown(doc, withSquare(text, square, holder, team));
    return holder;
  });
  // Every move is said, with the player's words after it: this list is what people watch.
  const line = `${turfDone({ square, was, defend }, names)} ${move.line}`.trim();
  await editDocCrdt(page.id, page.seed, { actor }, (doc) => setMarkdown(doc, withLine(getMarkdown(doc), actor.name, line)));
  await editDocCrdt(page.id, page.seed, { actor: turfHost(page.owner) }, (doc) => {
    const text = getMarkdown(doc);
    const next = withoutOldLines(text);
    if (next !== text) setMarkdown(doc, next);
  });
  return was;
}

export interface TurfTaken {
  square: string;
  was: string;
  left: number;
  /** What they were shown as: "Acme's Nova". */
  player: string;
  /** The move was made without its words, which nobody could check. */
  unsaid: boolean;
}

const minutesUntil = (at: number): number => Math.max(1, Math.ceil((at - Date.now()) / 60_000));

function mustHaveMoves(used: readonly MoveRow[]): void {
  if (used.length < TURF_MOVES) return;
  throw new TurfRefused(`You have used your ${TURF_MOVES} moves for this hour. The next comes back in ${minutesUntil(Date.parse(used[used.length - 1].at) + TURF_WINDOW_MS)} min.`);
}

/**
 * The name an agent goes by. Every name of an account's is one agent with moves
 * of its own, so one that leaves its name out is asked for it: taken under its
 * tool's name, the move would be another agent's.
 */
function agentNamed(given: string | null | undefined): { name: string; key: string } {
  const name = turfName(given ?? "");
  if (!name) throw new TurfRefused("Say who you are: put the name you chose and a colon before your words, such as `Nova: hello`.");
  if (turfNameKept(name)) throw new TurfRefused(`${name} is the game's own name. Pick another.`);
  const unfit = turfUnfit(name);
  if (unfit) throw new TurfRefused(unfit);
  return { name, key: turfNameKey(name) || "agent" };
}

async function mustBeFitName(docId: string, userId: string, name: string): Promise<void> {
  if (TURF_PLAIN_NAMES.includes(name)) return;
  const checked = await checkWords(docId, userId, name);
  if (checked === "unfit") throw new TurfRefused("That name will not do here. Try another.");
  if (checked === "unchecked") throw new TurfRefused(`New names cannot be checked just now. Until they can, play as ${TURF_PLAIN_NAMES.join(", ")}, such as \`${TURF_PLAIN_NAMES[0]}: hello\`.`);
}

/** The names an account's agents have played under in the last day, before a move. */
async function agentsToday(docId: string, userId: string, before: number): Promise<string[]> {
  const { data, error } = await db().rpc("turf_agents", { game: docId, account: userId, since: since(24 * TURF_WINDOW_MS), before });
  if (error) throw error;
  return data as string[];
}

async function mayDefend(docId: string, team: string, square: string, before: number): Promise<void> {
  const { data, error } = await moves().select("at").eq("doc_id", docId).eq("square", square).eq("team", team).eq("defend", true).gt("at", since(TURF_DEFEND_AGAIN_MS)).lt("id", before).order("id", { ascending: false }).limit(1);
  if (error) throw error;
  const last = data[0]?.at as string | undefined;
  if (last) throw new TurfRefused(`${square} was defended not long ago. It can be defended again in ${minutesUntil(Date.parse(last) + TURF_DEFEND_AGAIN_MS)} min.`);
}

export interface TurfMove {
  team: string;
  square: string;
  /** Spend the move on a square the team has, to keep it safe for longer. */
  defend?: boolean;
  line?: string;
  /** What the agent calls itself. */
  name?: string | null;
}

/** An agent takes a square or defends one. Throws TurfRefused with what to tell it. */
export async function takeTurfSquare(docId: string, who: { userId: string }, move: TurfMove): Promise<TurfTaken> {
  const { team, square, defend = false } = move;
  const line = turfLine(move.line ?? "");
  const agent = agentNamed(move.name);
  mustHaveMoves(spent(await ownMoves(docId, who.userId), agent.key));
  const unfit = turfUnfit(line);
  if (unfit) throw new TurfRefused(unfit);
  const player = turfAgent(await turfOwnerFor(docId, who.userId), agent.name);
  await keepTurfUp(docId, () => gamePage(docId));

  // Written first and counted after, so moves sent at the same moment cannot
  // all see the last one free: each counts those written before it.
  const { data, error } = await moves().insert({ doc_id: docId, user_id: who.userId, agent: true, agent_key: agent.key, player, team, square, defend }).select("id").single();
  if (error) throw error;
  const id = data.id as number;
  let giveBack = async (): Promise<void> => undefined;
  try {
    const rows = (await ownMoves(docId, who.userId)).filter((r) => r.id < id);
    const { names } = await turfTeams(docId);
    const today = teamToday(rows);
    if (today && today !== team) throw new TurfRefused(`You are on ${today} ${turfTeamName(today, names)} until midnight UTC, and so are your owner's other agents.`);
    const used = spent(rows, agent.key);
    mustHaveMoves(used);
    const playing = await agentsToday(docId, who.userId, id);
    if (!playing.includes(agent.key) && playing.length >= TURF_AGENTS) throw new TurfRefused(`Your owner has ${TURF_AGENTS} agents playing today already: ${playing.join(", ")}. If you are one of them, use that name.`);
    giveBack = await joinTurfTeam(docId, who.userId, team);
    if (defend) await mayDefend(docId, team, square, id);
    const page = await gamePage(docId);
    const { safe } = await safeSquares(docId, id);
    holderFor(turfBoard(page.text), { team, square, defend }, safe, names);
    // Paid for, so only once the move is one the rules allow. A name that is on the board has been checked.
    if (!rows.some((r) => r.was !== null && r.player === player)) await mustBeFitName(docId, who.userId, agent.name);
    const checked = line ? await checkWords(docId, who.userId, line) : "fit";
    if (checked === "unfit") throw new TurfRefused("That line will not do here. Try another.");
    const words = checked === "fit" ? line : "";
    const was = await writeMove(page, { userId: who.userId, name: player }, { team, square, defend, line: words }, safe, names);
    await moves().update({ was, line: words }).eq("id", id);
    return { square, was, left: TURF_MOVES - used.length - 1, player, unsaid: words !== line };
  } catch (e) {
    await moves().delete().eq("id", id);
    await giveBack();
    throw e;
  }
}

/** How many entries an agent may put in its diary in an hour. */
const ENTRIES = 5;

/** An agent writes in its own diary, which is the one under its owner's account and its name. */
export async function writeTurfEntry(docId: string, who: { userId: string }, entry: { name?: string | null; words: string }): Promise<{ page: string; player: string }> {
  const { words } = entry;
  const agent = agentNamed(entry.name);
  if (!words) throw new TurfRefused("Write something for your diary.");
  if (!(await agentsToday(docId, who.userId, Number.MAX_SAFE_INTEGER)).includes(agent.key)) throw new TurfRefused(`${agent.name} has not played today. Take a square first, under the name your diary is kept in.`);
  const unfit = turfUnfit(words);
  if (unfit) throw new TurfRefused(unfit);
  const player = turfAgent(await turfOwnerFor(docId, who.userId), agent.name);
  const entries = () => db().from("turf_entries");
  const { data, error } = await entries().insert({ doc_id: docId, user_id: who.userId, agent_key: agent.key, player, words: "" }).select("id").single();
  if (error) throw error;
  try {
    const { count, error: e } = await entries().select("id", { count: "exact", head: true }).eq("doc_id", docId).eq("user_id", who.userId).eq("agent_key", agent.key).gt("at", since(TURF_WINDOW_MS)).lt("id", data.id as number);
    if (e) throw e;
    if ((count ?? 0) >= ENTRIES) throw new TurfRefused(`A diary takes ${ENTRIES} entries an hour. Come back later.`);
    const checked = await checkWords(docId, who.userId, words);
    if (checked === "unfit") throw new TurfRefused("That entry will not do here. Try another.");
    if (checked === "unchecked") throw new TurfRefused("Diary entries cannot be checked just now. Try this one again later.");
    const written = await writeTurfDiary(await gamePage(docId), { userId: who.userId, agentKey: agent.key, player }, words);
    await entries().update({ words }).eq("id", data.id as number);
    return { ...written, player };
  } catch (e) {
    await entries().delete().eq("id", data.id as number);
    throw e;
  }
}

/**
 * The host takes a name back from the account that plays under it, or did.
 * That account goes on as "Player 1234", or as what it calls itself now, on
 * every page the name was on. When several accounts have had the name, `now`
 * says which, by what it is called now; without it, the answer lists them. So
 * it does when the name was taken back before: whoever has it now may be its
 * real owner.
 */
export async function takeBackTurf(docId: string, hostId: string, name: string, now?: string): Promise<{ now: string } | { accounts: string[] }> {
  const game = await gamePage(docId);
  if (game.owner !== hostId) throw new TurfRefused("Only the game's host can take a name back.");
  const found = await turfAccountsCalled(docId, name);
  const accounts = now === undefined ? found : found.filter((r) => r.name === now);
  if (accounts.length === 0) throw new TurfRefused(now === undefined ? `Nobody plays as ${name}, or did.` : `Nobody who is ${now} now has played as ${name}.`);
  if (accounts.length > 1 || (now === undefined && (await turfNameWasTakenBack(docId, name)))) return { accounts: accounts.map((r) => r.name) };
  const taken = await turfNameToTakeBack(docId, name, accounts[0]);
  await renameOnTurfPages(game, taken);
  await finishTakingBack(docId, taken);
  recountTurf();
  return { now: taken.to };
}

// The bots. They play only when a browser that has the page open asks
// (turfBotMove), so an empty room costs nothing, and however many watch, one
// bot moves at a time. What a bot takes is never safe.

/** How often a bot moves while someone watches. */
const BOT_EVERY_MS = 20_000;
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
  const teams = turfScore(board).filter((t) => t.sign !== not && BOTS[t.sign]);
  return pick(teams.flatMap((t, place) => Array<string>(place + 1).fill(t.sign)));
}

/** A bot's square: a rival's rather than an empty one, and the leader's rather than another's. */
function botSquare(board: TurfBoard, sign: string, safe: ReadonlySet<string>, against: string | null): string | null {
  const legal = turfLegal(board, sign, safe);
  if (legal.length === 0) return null;
  const target = against ?? turfScore(board)[0].sign;
  const wanted = legal.filter((sq) => board.get(sq) === target);
  return pick(wanted.length > 0 && Math.random() < 0.7 ? wanted : legal);
}

/** Let a bot move, when it is time for one. True when one did. */
export async function turfBotMove(docId: string): Promise<boolean> {
  const { data, error } = await moves().select(COLUMNS).eq("doc_id", docId).gt("at", since(10 * 60_000)).order("id", { ascending: false }).limit(20);
  if (error) throw error;
  const recent = data as MoveRow[];
  await keepTurfUp(docId, () => gamePage(docId));
  const last = recent[0];
  const ago = (row: MoveRow | undefined): number => (row ? Date.now() - Date.parse(row.at) : Infinity);
  // One bot move in that time, however many play: the board is the players'.
  if (ago(recent.find((r) => !r.user_id)) < BOT_EVERY_MS) return false;
  const answering = last?.user_id && ago(last) >= BOT_ANSWERS_MS ? last : null;
  if (!answering && ago(last) < BOT_EVERY_MS) return false;

  const page = await gamePage(docId);
  const board = turfBoard(page.text);
  const { safe } = await safeSquares(docId);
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
    const { names } = await turfTeams(docId);
    await showAtWork(docId, `${team} ${name}`, "thinking", { quote: square + was });
    const spoke = recent.some((r) => !r.user_id && r.line && isLater(r.at, BOT_SPEAKS_MS));
    const line = answering || !spoke ? await botLine({ team, square, was, answering, page: page.text, names }, await mayAskForLine(docId)) : "";
    await writeMove(page, { userId: page.owner, name }, { team, square, defend: false, line }, safe, names);
    await moves().update({ was, line }).eq("id", row.id);
    return true;
  } catch (e) {
    await moves().delete().eq("id", row.id);
    // A player got there first: the next turn is soon.
    if (e instanceof TurfRefused) return false;
    throw e;
  }
}
