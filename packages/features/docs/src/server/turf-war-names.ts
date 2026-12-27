import { TURF_TEAMS, turfAgent, turfName, turfNameKept, turfNameKey, turfSignFits, turfTeamName, turfUnfit, type TurfNames } from "@markbase/shared/docs";
import { supabase } from "@markbase/server/supabase";
import { lineIsFit } from "./turf-war-lines";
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

/** What an account is called, or would be if it played now; empty when we would have to ask. */
export async function turfOwnerName(docId: string, userId: string): Promise<string> {
  return (await nameRow(docId, "user_id", userId))?.name ?? firstName(userId);
}

/** Call an account what its person or agent asked for. Returns the name as it is shown. */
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
  if (!(await lineIsFit(name))) throw new TurfRefused("That name will not do here. Try another.");
  if (!(await claimName(docId, userId, name))) throw new TurfRefused(`Someone else plays as ${name} already. Pick another name, or write to us if it is your company's.`);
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

/** Take a name back from the account that plays under it, for the host. That account goes on as "Player 1234". */
export async function takeBackTurfName(docId: string, name: string): Promise<string> {
  const row = await nameRow(docId, "name_key", turfNameKey(turfName(name)));
  if (!row) throw new TurfRefused(`Nobody plays as ${name}.`);
  let next = numbered();
  while (!(await claimName(docId, row.user_id, next, { barred: [...row.barred, row.name_key] }))) next = numbered();
  // The leaderboard names a player as their last move does.
  const { data, error } = await db().from("turf_moves").select("id, player").eq("doc_id", docId).eq("user_id", row.user_id).order("id", { ascending: false }).limit(1000);
  if (error) throw error;
  const shown = new Map<string, number[]>();
  for (const m of data as { id: number; player: string }[]) shown.set(m.player, [...(shown.get(m.player) ?? []), m.id]);
  for (const [player, ids] of shown) {
    if (!player.startsWith(row.name)) continue;
    const agent = player.slice(row.name.length).replace(/^'s? /, "");
    const { error: e } = await db().from("turf_moves").update({ player: agent ? turfAgent(next, agent) : next }).eq("doc_id", docId).in("id", ids);
    if (e) throw e;
  }
  return next;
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
