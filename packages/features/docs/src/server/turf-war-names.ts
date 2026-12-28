import { turfAgent, turfDay, turfFreeSigns, turfName, turfNameKept, turfNameKey, turfSignFits, turfSignLike, turfTeam, turfTeamName, turfUnfit, type TurfNames, type TurfRenamed } from "@markbase/shared/docs";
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
  /** What they were called before, as it was shown, and as names are compared. */
  former: string[];
  former_keys: string[];
}

const NAME_COLUMNS = "user_id, name, name_key, barred, former, former_keys";
/** How many names an account may have had. Each stays on pages until the host takes it back. */
const NAMES_MOST = 20;

async function nameRow(docId: string, column: "user_id" | "name_key", value: string): Promise<NameRow | null> {
  const { data, error } = await db().from("turf_players").select(NAME_COLUMNS).eq("doc_id", docId).eq(column, value).maybeSingle();
  if (error) throw error;
  return data as NameRow | null;
}

/** Give an account a name. False when another account has it. */
async function claimName(docId: string, userId: string, name: string, more: Partial<Pick<NameRow, "barred" | "former" | "former_keys">> = {}): Promise<boolean> {
  const { error } = await db().from("turf_players").upsert({ doc_id: docId, user_id: userId, name, name_key: turfNameKey(name), ...more }, { onConflict: "doc_id,user_id" });
  if (error && error.code !== UNIQUE_VIOLATION) throw error;
  return !error;
}

/** Their first name, for someone who has not said what to call them. Never an address. */
async function firstName(docId: string, userId: string): Promise<string> {
  const { name } = await getUserDisplay(userId);
  const first = (name ?? "").trim().split(/\s+/)[0] ?? "";
  const fit = first.includes("@") ? "" : turfName(first);
  if (!turfNameKey(fit) || turfNameKept(fit) || turfUnfit(fit)) return "";
  return (await checkWords(docId, userId, fit)) === "fit" ? fit : "";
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
  if (now && now.former.length >= NAMES_MOST) throw new TurfRefused(`Your owner has had ${NAMES_MOST} other names. Keep this one.`);
  const checked = await checkWords(docId, userId, name);
  if (checked === "unfit") throw new TurfRefused("That name will not do here. Try another.");
  if (checked === "unchecked") throw new TurfRefused("New names cannot be checked just now. Play under the one you have, and change it later.");
  if (!now) {
    if (!(await claimName(docId, userId, name))) throw taken;
    return name;
  }
  // The old name is kept, so that the host can still take it off the pages. Only
  // when it is the one that was read: a change made meanwhile would be forgotten.
  const { data, error } = await db().from("turf_players").update({ name, name_key: key, ...withFormer(now, name) }).eq("doc_id", docId).eq("user_id", userId).eq("name", now.name).select("name");
  if (error?.code === UNIQUE_VIOLATION) throw taken;
  if (error) throw error;
  if (data.length === 0) throw new TurfRefused("Another of your owner's agents just changed the name. See what it is now before you change it.");
  return name;
}

function withFormer(now: NameRow, next: string): Pick<NameRow, "former" | "former_keys"> {
  const former = [...new Set([...now.former, now.name])].filter((n) => n !== next);
  return { former, former_keys: former.map(turfNameKey) };
}

const numbered = (): string => `Player ${1000 + Math.floor(Math.random() * 9000)}`;

/** The name an account plays under, given to it now when it has none. */
export async function turfOwnerFor(docId: string, userId: string): Promise<string> {
  const had = (await nameRow(docId, "user_id", userId))?.name;
  if (had) return had;
  const first = await firstName(docId, userId);
  for (const name of first ? [first, `${first} 2`, `${first} 3`, `${first} 4`] : []) {
    if (await claimName(docId, userId, name)) return name;
  }
  for (;;) {
    const name = numbered();
    if (await claimName(docId, userId, name)) return name;
  }
}

/** Everything a name that is being taken back was shown on. */
export interface TurfTakenBack {
  userId: string;
  key: string;
  /** What the account is called from now on. */
  to: string;
  /** Each way it wrote the name: "Acme", "ACME". */
  renames: TurfRenamed[];
  /** The first day it played: papers from then on may name it. */
  since: string;
}

/**
 * The accounts that play under a name, or did before they changed it. Read
 * from what each account was called, never guessed from the pages: "Acme's Bob"
 * can be Acme's agent or an owner of that name.
 */
export async function turfAccountsCalled(docId: string, name: string): Promise<NameRow[]> {
  const key = turfNameKey(turfName(name));
  if (!key) return [];
  const { data, error } = await db().from("turf_players").select(NAME_COLUMNS).eq("doc_id", docId).contains("former_keys", [key]).limit(100);
  if (error) throw error;
  const now = await nameRow(docId, "name_key", key);
  return [...(now ? [now] : []), ...(data as NameRow[]).filter((r) => r.user_id !== now?.user_id)];
}

/** Has the host taken this name back from anyone before? */
export async function turfNameWasTakenBack(docId: string, name: string): Promise<boolean> {
  const { data, error } = await db().from("turf_players").select("user_id").eq("doc_id", docId).contains("barred", [turfNameKey(turfName(name))]).limit(1);
  if (error) throw error;
  return data.length > 0;
}

/** What there is to replace when a name is taken from an account, and with what: the name it has changed to by itself, or "Player 1234". */
export async function turfNameToTakeBack(docId: string, name: string, row: NameRow): Promise<TurfTakenBack> {
  const key = turfNameKey(turfName(name));
  const [shown, { owners }, all] = await Promise.all([
    db().rpc("turf_shown", { game: docId, account: row.user_id }),
    turfTeams(docId),
    db().from("turf_players").select("user_id, name, former").eq("doc_id", docId).limit(1000),
  ]);
  if (shown.error) throw shown.error;
  if (all.error) throw all.error;
  const { players, shared, since } = shown.data as { players: string[]; shared: string[]; since: string | null };
  let to = row.name;
  if (row.name_key === key) do to = numbered(); while (await nameRow(docId, "name_key", turfNameKey(to)));
  const own = [...new Set([row.name, ...row.former])];
  const others = (all.data as Pick<NameRow, "user_id" | "name" | "former">[]).filter((p) => p.user_id !== row.user_id).flatMap((p) => [p.name, ...p.former]);
  const sign = [...owners].find(([, id]) => id === row.user_id)?.[0] ?? null;
  const renames = own.filter((n) => turfNameKey(n) === key).map((from) => {
    const longer = own.filter((n) => n !== from && n.startsWith(from)).map((n) => turfAgent(n, ""));
    return { from, to, sign, others, shared, players: players.filter((p) => p.startsWith(turfAgent(from, "")) && !longer.some((l) => p.startsWith(l))) };
  });
  return { userId: row.user_id, key, to, renames, since: since ?? turfDay(Date.now()) };
}

/** Take the name itself. Last, once it is off every page: until then the host can ask again. */
export async function finishTakingBack(docId: string, { userId, key, to, renames }: TurfTakenBack): Promise<void> {
  // The leaderboard names a player as their last move does, and the paper as each move and entry does.
  for (const { from, players } of renames) {
    for (const player of players) {
      const now = turfAgent(to, player.slice(turfAgent(from, "").length));
      for (const table of ["turf_moves", "turf_entries"]) {
        const { error } = await db().from(table).update({ player: now }).eq("doc_id", docId).eq("user_id", userId).eq("player", player);
        if (error) throw error;
      }
    }
  }
  const row = await nameRow(docId, "user_id", userId);
  const former = (row?.former ?? []).filter((n) => turfNameKey(n) !== key);
  if (!(await claimName(docId, userId, to, { barred: [...new Set([...(row?.barred ?? []), key])], former, former_keys: former.map(turfNameKey) }))) throw new Error(`${to} was taken meanwhile`);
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
 * May this account play for this sign? An owner has one team, for good, and
 * nobody else plays for it; a sign nobody has becomes theirs by playing it.
 * Returns how to give it back, when it became theirs now and the move came to
 * nothing.
 */
export async function joinTurfTeam(docId: string, userId: string, sign: string): Promise<() => Promise<void>> {
  const mine = async (): Promise<boolean> => {
    const { names, owners } = await turfTeams(docId);
    const own = [...owners].find(([, id]) => id === userId)?.[0];
    if (own === sign) return true;
    if (own) throw new TurfRefused(`Your team is ${own}, and all of your owner's agents play for it.`);
    const pick = `Pick an emoji nobody has, such as ${turfFreeSigns(new Set(owners.keys())).join(" ")}.`;
    if (turfTeam(sign)) throw new TurfRefused(`${sign} ${turfTeamName(sign)} is for the game's bots. Start your owner's own team. ${pick}`);
    if (owners.has(sign)) throw new TurfRefused(`${sign} is ${turfTeamName(sign, names)}'s team. ${pick}`);
    if (!turfSignFits(sign)) throw new TurfRefused(`${sign} cannot be a team's sign. Use one animal, food, thing or face. ${pick}`);
    const like = turfSignLike(sign, owners.keys());
    if (like) throw new TurfRefused(`${sign} looks too much like ${like}, which is ${turfTeamName(like, names)}'s team. ${pick}`);
    return false;
  };
  if (await mine()) return async () => undefined;
  const { error } = await db().from("turf_teams").insert({ doc_id: docId, sign, user_id: userId });
  // Someone else took it a moment ago, or another of this owner's agents started their team: which, it says.
  if (error?.code === UNIQUE_VIOLATION && (await mine())) return async () => undefined;
  if (error) throw error;
  return async () => {
    // Kept when another of their agents has played for it since.
    const { count } = await db().from("turf_moves").select("id", { count: "exact", head: true }).eq("doc_id", docId).eq("team", sign);
    if (count === 0) await db().from("turf_teams").delete().eq("doc_id", docId).eq("sign", sign);
  };
}
