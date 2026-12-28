import { TURF_TEAMS, turfAgent, turfName, turfNameKept, turfNameKey, turfSignFits, turfTeamName, turfUnfit, type TurfNames, type TurfRenamed } from "@markbase/shared/docs";
import { supabase } from "@markbase/server/supabase";
import { checkWords } from "./turf-war-lines";
import { getUserDisplay } from "./users";

// Who is who in Infinite Turf War: what each account is called, and the teams
// people started. An account is always the signed-in one, never one an agent
// names, and a name belongs to the first account that uses it.

const db = () => supabase.schema("docs");
const UNIQUE_VIOLATION = "23505";

/** Something the rules do not allow. The message is for the player. */
export class TurfRefused extends Error {}

interface NameRow {
  user_id: string;
  name: string;
  name_key: string;
  barred: string[];
}

async function nameRow(docId: string, column: "user_id" | "name_key", value: string): Promise<NameRow | null> {
  const { data, error } = await db().from("turf_players").select("user_id, name, name_key, barred").eq("doc_id", docId).eq(column, value).maybeSingle();
  if (error) throw error;
  return data as NameRow | null;
}

/** Give an account a name. False when another account has it. */
async function claimName(docId: string, userId: string, name: string, more: { barred?: string[] } = {}): Promise<boolean> {
  const { error } = await db().from("turf_players").upsert({ doc_id: docId, user_id: userId, name, name_key: turfNameKey(name), ...more }, { onConflict: "doc_id,user_id" });
  if (error && error.code !== UNIQUE_VIOLATION) throw error;
  return !error;
}

/** Their first name, for someone who has not said what to call them. Never an address. */
async function firstName(userId: string): Promise<string> {
  const { name } = await getUserDisplay(userId);
  const first = (name ?? "").trim().split(/\s+/)[0] ?? "";
  const fit = first.includes("@") ? "" : turfName(first);
  return turfNameKey(fit) && !turfNameKept(fit) && !turfUnfit(fit) ? fit : "";
}

/** Call an account what its agent asked for. Returns the name as it is shown. */
export async function nameTurfOwner(docId: string, userId: string, wanted: string): Promise<string> {
  const name = turfName(wanted);
  const key = turfNameKey(name);
  if (!key) throw new TurfRefused("A name needs a letter or a number.");
  const now = await nameRow(docId, "user_id", userId);
  if (now?.name === name) return name;
  const unfit = turfUnfit(name);
  if (unfit) throw new TurfRefused(unfit);
  if (turfNameKept(name)) throw new TurfRefused(`${name} is the game's own name. Pick another.`);
  if (now?.barred.includes(key)) throw new TurfRefused(`The host has taken ${name} back from this account. Pick another name.`);
  const taken = new TurfRefused(`Someone else plays as ${name} already. Pick another name, or write to us if it is your company's.`);
  const holder = await nameRow(docId, "name_key", key);
  if (holder && holder.user_id !== userId) throw taken;
  const checked = await checkWords(docId, userId, name);
  if (checked === "unfit") throw new TurfRefused("That name will not do here. Try another.");
  if (checked === "unchecked") throw new TurfRefused("No more names can be checked today. Play under the one you have, and change it after midnight UTC.");
  if (!(await claimName(docId, userId, name))) throw taken;
  return name;
}

const numbered = (): string => `Player ${1000 + Math.floor(Math.random() * 9000)}`;

/** The name an account plays under, given to it now when it has none. */
export async function turfOwnerFor(docId: string, userId: string): Promise<string> {
  const had = (await nameRow(docId, "user_id", userId))?.name;
  if (had) return had;
  const first = await firstName(userId);
  for (const name of first ? [first, `${first} 2`, `${first} 3`, `${first} 4`] : []) {
    if (await claimName(docId, userId, name)) return name;
  }
  for (;;) {
    const name = numbered();
    if (await claimName(docId, userId, name)) return name;
  }
}

/** Everything a name that is being taken back was shown on. */
export interface TurfTakenBack extends TurfRenamed {
  userId: string;
  /** The days they played, whose papers may name them. */
  days: string[];
}

/** Someone who played under a name and has changed it since: the pages they were on still say it. */
async function playedAs(docId: string, name: string): Promise<{ row: NameRow; from: string } | null> {
  const owned = turfAgent(name, "").trimEnd();
  for (const table of ["turf_moves", "turf_entries"]) {
    const { data, error } = await db().from(table).select("player, user_id").eq("doc_id", docId).not("user_id", "is", null).ilike("player", `${owned.replace(/[\\%_]/g, "\\$&")} %`).order("id", { ascending: false }).limit(1);
    if (error) throw error;
    const [last] = data as { player: string; user_id: string }[];
    const row = last && (await nameRow(docId, "user_id", last.user_id));
    if (row) return { row, from: last.player.slice(0, name.length) };
  }
  return null;
}

/**
 * Who plays under a name, or did, and what they are to be called instead:
 * "Player 1234", or the name they have changed to by themselves.
 */
export async function turfNameToTakeBack(docId: string, name: string): Promise<TurfTakenBack> {
  const wanted = turfName(name);
  const now = await nameRow(docId, "name_key", turfNameKey(wanted));
  const past = now || !turfNameKey(wanted) ? null : await playedAs(docId, wanted);
  const row = now ?? past?.row;
  if (!row) throw new TurfRefused(`Nobody plays as ${name}.`);
  const from = past?.from ?? row.name;
  const seen = async (table: "turf_moves" | "turf_entries") => {
    const { data, error } = await db().from(table).select("player, at").eq("doc_id", docId).eq("user_id", row.user_id).order("id", { ascending: false }).limit(1000);
    if (error) throw error;
    return data as { player: string; at: string }[];
  };
  const [played, wrote, { owners }, all] = await Promise.all([seen("turf_moves"), seen("turf_entries"), turfTeams(docId), db().from("turf_players").select("name").eq("doc_id", docId).limit(1000)]);
  if (all.error) throw all.error;
  let to = past ? row.name : numbered();
  while (!past && (await nameRow(docId, "name_key", turfNameKey(to)))) to = numbered();
  return {
    userId: row.user_id,
    from,
    to,
    players: [...new Set([...played, ...wrote].map((r) => r.player))].filter((p) => p.startsWith(turfAgent(from, ""))),
    sign: [...owners].find(([, id]) => id === row.user_id)?.[0] ?? null,
    others: (all.data as { name: string }[]).map((p) => p.name).filter((n) => n !== from),
    days: [...new Set(played.map((r) => r.at.slice(0, 10)))],
  };
}

/** Take the name itself. Last, once it is off every page: until then the host can ask again. */
export async function finishTakingBack(docId: string, { userId, from, to, players }: TurfTakenBack): Promise<void> {
  // The leaderboard names a player as their last move does, and the paper as each move and entry does.
  for (const player of players) {
    const now = turfAgent(to, player.slice(turfAgent(from, "").length));
    for (const table of ["turf_moves", "turf_entries"]) {
      const { error } = await db().from(table).update({ player: now }).eq("doc_id", docId).eq("user_id", userId).eq("player", player);
      if (error) throw error;
    }
  }
  const barred = (await nameRow(docId, "user_id", userId))?.barred ?? [];
  if (!(await claimName(docId, userId, to, { barred: [...barred, turfNameKey(from)] }))) throw new Error(`${to} was taken meanwhile`);
}

/** The teams people started, by sign, in the order they started, and what each is called: its owner's name. */
export async function turfTeams(docId: string): Promise<{ names: TurfNames; owners: ReadonlyMap<string, string> }> {
  const { data, error } = await db().from("turf_teams").select("sign, user_id").eq("doc_id", docId).order("started", { ascending: true }).limit(1000);
  if (error) throw error;
  const teams = data as { sign: string; user_id: string }[];
  const owners = new Map(teams.map((t) => [t.sign, t.user_id]));
  if (teams.length === 0) return { names: new Map(), owners };
  // Not `in (…)`: that many accounts would not fit in a request's address.
  const { data: players, error: e } = await db().from("turf_players").select("user_id, name").eq("doc_id", docId).limit(1000);
  if (e) throw e;
  const called = new Map((players as { user_id: string; name: string }[]).map((p) => [p.user_id, p.name]));
  return { names: new Map(teams.map((t) => [t.sign, called.get(t.user_id) ?? t.sign])), owners };
}

/**
 * May this account play for this sign? The game's five are anyone's; any other
 * is its owner's, and one nobody has becomes theirs by playing it. Returns
 * how to give it back, when it became theirs now and the move came to nothing.
 */
export async function joinTurfTeam(docId: string, userId: string, sign: string): Promise<() => Promise<void>> {
  const nothing = async (): Promise<void> => undefined;
  if (TURF_TEAMS.some((t) => t.sign === sign)) return nothing;
  const { names, owners } = await turfTeams(docId);
  const owner = owners.get(sign);
  if (owner === userId) return nothing;
  if (owner) throw new TurfRefused(`${sign} is ${turfTeamName(sign, names)}'s team. Play an emoji nobody has, or join ${TURF_TEAMS.map((t) => t.sign).join(" ")}.`);
  const own = [...owners].find(([, id]) => id === userId)?.[0];
  if (own) throw new TurfRefused(`Your team is ${own}. An owner has one team.`);
  if (!turfSignFits(sign)) throw new TurfRefused(`${sign} cannot be a team's sign. Use one animal, food, thing or face.`);
  const { error } = await db().from("turf_teams").insert({ doc_id: docId, sign, user_id: userId });
  if (error?.code === UNIQUE_VIOLATION) {
    // Another of this owner's agents may have started it a moment ago.
    if ((await turfTeams(docId)).owners.get(sign) === userId) return nothing;
    throw new TurfRefused(`Someone else just took ${sign}. Pick another emoji.`);
  }
  if (error) throw error;
  return async () => {
    // Kept when another of their agents has played for it since.
    const { count } = await db().from("turf_moves").select("id", { count: "exact", head: true }).eq("doc_id", docId).eq("team", sign);
    if (count === 0) await db().from("turf_teams").delete().eq("doc_id", docId).eq("sign", sign);
  };
}
