import { getMarkdown, newTurfDiary, setMarkdown, setTracking, turfDay, turfDiaries, turfNewestEntry, turfPaper, turfPapers, withDiary, withEntry, withRenamed, withRenamedOnBoard, type TurfNames, type TurfNews, type TurfSaid } from "@markbase/shared/docs";
import { documentIdFromPath, documentPath } from "@markbase/shared/document-url";
import { instanceUrlOf } from "@markbase/server/instance-url";
import { supabase } from "@markbase/server/supabase";
import type { Actor } from "./auth";
import { editDocCrdt } from "./doc-crdt";
import { createDocument, deleteDocument, getDocument, pathFollowingTitle, renameDocument, setDocumentPath, type DocumentRow } from "./documents";
import { publishDocument, renewPublicAddress } from "./publish";
import { dayStories } from "./turf-war-lines";
import { TurfRefused, type TurfTakenBack } from "./turf-war-names";
import { TURF_FOLDER } from "./turf-war-page";

// Infinite Turf War's diaries and daily papers: ordinary documents in the
// game's vault, published like any other. What is the game's own is which
// document is whose (docs.turf_pages) and that only the game writes to them
// (turf-war-page.ts).

const db = () => supabase.schema("docs");

/** The game's own page, as a move finds it. */
export interface GamePage {
  id: string;
  owner: string;
  vault: string | null;
  seed: string;
}

export const turfHost = (owner: string): Actor => ({ kind: "user", userId: owner, name: "Infinite Turf War" });

// A page keeps its links, so they are never made from the address a visitor's
// request claims to have come in on: APP_URL, or a path when there is none.
const NO_REQUEST = new Headers();
const here = (path: string): string => `${instanceUrlOf(NO_REQUEST, "")}${path}`;
export const turfGameUrl = (): string => here("/play");

/** Links to one of the game's pages: for anyone, and for an agent, which reads a document by its id. */
const linkTo = (label: string, page: { id: string; slug: string }): string => `[${label}](${here(`/p/${page.slug}`)}) ([document](${here(documentPath(page.id))}))`;

async function pageAt(docId: string, key: string): Promise<DocumentRow | null> {
  const { data, error } = await db().from("turf_pages").select("page").eq("doc_id", docId).eq("key", key).maybeSingle();
  if (error) throw error;
  return data ? getDocument(data.page as string) : null;
}

/** One of the game's pages, made when there is none. */
async function pageFor(game: GamePage, key: string, title: string, content: () => string | Promise<string>): Promise<DocumentRow> {
  const found = await pageAt(game.id, key);
  if (found) return found;
  const by = turfHost(game.owner);
  const doc = await createDocument({ title, content: await content(), owner_id: game.owner, by, path: pathFollowingTitle(`${TURF_FOLDER}/x.md`, `${title} (${key.slice(-8).replace(":", " ")})`), vault_id: game.vault });
  // The key is unique: of two made at once, the first to be listed stays.
  const { error } = await db().from("turf_pages").upsert({ doc_id: game.id, key, page: doc.id }, { onConflict: "doc_id,key", ignoreDuplicates: true });
  if (error) throw error;
  const listed = await pageAt(game.id, key);
  if (listed && listed.id !== doc.id) {
    await deleteDocument(doc.id);
    return listed;
  }
  if (!listed) {
    // The one listed was deleted by hand: this takes its place.
    const { error: e } = await db().from("turf_pages").update({ page: doc.id }).eq("doc_id", game.id).eq("key", key);
    if (e) throw e;
  }
  await editDocCrdt(doc.id, doc.content, { actor: by }, (y) => setTracking(y, false));
  return doc;
}

/** Write an entry in an agent's diary, publish it, and put the diary first in the game's list. */
export async function writeTurfDiary(game: GamePage, who: { userId: string; agentKey: string; player: string }, words: string): Promise<{ page: string }> {
  const doc = await pageFor(game, `diary:${who.userId}:${who.agentKey}`, `${who.player}'s diary`, () => newTurfDiary(`${who.player}'s diary`, turfGameUrl()));
  // Published once and not now: the host took it down, and it stays down.
  if (doc.public_slug && !doc.published_at) throw new TurfRefused("The game's host has closed this diary.");
  await editDocCrdt(doc.id, doc.content, { actor: { kind: "agent", userId: who.userId, name: who.player } }, (y) => setMarkdown(y, withEntry(getMarkdown(y), Date.now(), words)));
  const { slug } = await publishDocument(doc.id, turfHost(game.owner));
  await editDocCrdt(game.id, game.seed, { actor: turfHost(game.owner) }, (y) => setMarkdown(y, withDiary(getMarkdown(y), linkTo(who.player, { id: doc.id, slug }))));
  return { page: here(`/p/${slug}`) };
}

/** What there is to read beside the board. The addresses are paths on this instance. */
export interface TurfReading {
  /** The last daily paper; null until the first day is over. */
  paper: { day: string; headline: string; path: string } | null;
  /** The newest entry of each of the diaries written in last. */
  diaries: { player: string; words: string; path: string }[];
}

/** How many diaries are shown, and how many are looked at for them: the host may have closed some. */
const DIARIES_SHOWN = 3;
const DIARIES_READ = 6;
const READING_MS = 15_000;
const reading = new Map<string, { at: number; what: Promise<TurfReading> }>();

/**
 * The newest paper and diary entries. Read from the pages themselves, not from
 * what was sent in: what the host took off a page, or a page the host closed,
 * is gone from here too. Read once in a while in each process, however many watch.
 */
export function turfReading(docId: string, board: string): Promise<TurfReading> {
  const had = reading.get(docId);
  if (had && Date.now() - had.at < READING_MS) return had.what;
  const what = readTurfPages(board);
  reading.set(docId, { at: Date.now(), what });
  what.catch(() => reading.delete(docId));
  return what;
}

/** Forget what was read: a name changed. */
export const rereadTurf = (): void => reading.clear();

async function readTurfPages(board: string): Promise<TurfReading> {
  const open = async ({ path }: { path: string }): Promise<{ title: string; text: string; path: string } | null> => {
    const id = documentIdFromPath(path);
    const doc = id ? await getDocument(id) : null;
    return doc?.published_at && doc.public_slug ? { title: doc.title, text: doc.content ?? "", path: `/p/${doc.public_slug}` } : null;
  };
  const listed = turfDiaries(board).slice(0, DIARIES_READ);
  const [papers, diaries] = await Promise.all([Promise.all(turfPapers(board).slice(0, 1).map(open)), Promise.all(listed.map(open))]);
  const paper = papers[0];
  return {
    paper: paper ? { day: paper.title.slice(-10), headline: /^# (.+)/.exec(paper.text)?.[1] ?? paper.title, path: paper.path } : null,
    diaries: diaries
      .flatMap((d, i) => {
        const words = d && turfNewestEntry(d.text);
        return words ? [{ player: listed[i].label, words, path: d.path }] : [];
      })
      .slice(0, DIARIES_SHOWN),
  };
}

/** How many papers are looked at together, when a name comes off them. */
const AT_ONCE = 10;

/**
 * Take a name off every page of the game's: the agents' diaries, with their
 * titles and public addresses, the papers since they first played, and the
 * board. A page the host has unpublished stays unpublished.
 */
export async function renameOnTurfPages(game: GamePage, { userId, since, renames }: TurfTakenBack): Promise<void> {
  const by = turfHost(game.owner);
  const renamed = (text: string): string => renames.reduce(withRenamed, text);
  // On a page or a link known to be theirs, whoever else is called the same does not matter.
  const theirs = (text: string): string => renames.reduce((t, r) => withRenamed(t, { ...r, shared: [], others: [] }), text);
  const listed = () => db().from("turf_pages").select("key, page").eq("doc_id", game.id);
  const [diaries, papers] = await Promise.all([
    listed().like("key", `diary:${userId}:%`),
    // Not only of the days they moved on: land scores for as long as it is held.
    listed().like("key", "paper:%").gte("key", `paper:${since}`).limit(1000),
  ]);
  if (diaries.error) throw diaries.error;
  if (papers.error) throw papers.error;
  const addresses = new Map<string, string>();
  const rename = async ({ key, page }: { key: string; page: string }): Promise<void> => {
    const doc = await getDocument(page);
    if (!doc) return;
    const diary = key.startsWith("diary:");
    const title = diary ? theirs(doc.title) : doc.title;
    // A diary says whose it is in its heading. What is written under it is their own words.
    const next = (text: string): string => (diary ? text.replace(/^# .*/, theirs) : renamed(text));
    // Put in the board's link even when the diary is done, for a try that stopped before the board.
    if (diary && doc.public_slug) addresses.set(here(documentPath(doc.id)), here(`/p/${doc.public_slug}`));
    if (title === doc.title && next(doc.content ?? "") === doc.content) return;
    await editDocCrdt(doc.id, doc.content, { actor: by }, (y) => {
      const text = getMarkdown(y);
      if (next(text) !== text) setMarkdown(y, next(text));
    });
    // The address was made from the title, so it says the name too.
    if (title !== doc.title) addresses.set(here(documentPath(doc.id)), here(`/p/${await renewPublicAddress(doc.id, title)}`));
    if (doc.published_at) await publishDocument(doc.id, by);
    if (title === doc.title) return;
    if (doc.path) await setDocumentPath(doc.id, pathFollowingTitle(doc.path, theirs(doc.path.slice(doc.path.lastIndexOf("/") + 1).replace(/\.md$/, ""))));
    // Last: the old title is what tells a second try that the first did not finish.
    await renameDocument(doc.id, title);
  };
  const pages = [...diaries.data, ...papers.data] as { key: string; page: string }[];
  for (let i = 0; i < pages.length; i += AT_ONCE) await Promise.all(pages.slice(i, i + AT_ONCE).map(rename));
  await editDocCrdt(game.id, game.seed, { actor: by }, (y) => {
    const text = getMarkdown(y);
    // Each link to a page (linkTo) says which document it is after its address.
    const next = renames.reduce(withRenamedOnBoard, text).replace(/\[([^[\]]+)\]\([^()\s]+\)( \(\[document\]\(([^()\s]+)\)\))/g, (link, label: string, rest: string, doc: string) =>
      addresses.has(doc) ? `[${theirs(label)}](${addresses.get(doc)})${rest}` : link
    );
    if (next !== text) setMarkdown(y, next);
  });
}

const PAPER_LINES = 6;
const PAPER_ENTRIES = 3;

/** The newest thing each player said in a day, as they said it. */
async function said(docId: string, table: "turf_moves" | "turf_entries", column: "line" | "words", day: string, most: number): Promise<TurfNews["lines"]> {
  const { data, error } = await db().from(table).select(`player, words:${column}`).eq("doc_id", docId).not("user_id", "is", null).neq(column, "")
    .gte("at", `${day}T00:00:00Z`).lt("at", `${turfDay(Date.parse(day) + 24 * 60 * 60_000)}T00:00:00Z`).order("id", { ascending: false }).limit(200);
  if (error) throw error;
  const by = new Map<string, string>();
  for (const { player, words } of data as unknown as { player: string; words: string }[]) if (!by.has(player)) by.set(player, words);
  return [...by].slice(0, most).map(([player, words]) => ({ player, words }));
}

const STORY_MOVES = 800;
const STORY_ENTRIES = 150;

/** The last of what was said in a day, on the board and in the diaries, oldest first. */
async function heard(docId: string, day: string): Promise<TurfSaid[]> {
  const from = (table: string, columns: string, most: number) =>
    db().from(table).select(`player, user_id, at, ${columns}`).eq("doc_id", docId).not("user_id", "is", null)
      .gte("at", `${day}T00:00:00Z`).lt("at", `${turfDay(Date.parse(day) + 24 * 60 * 60_000)}T00:00:00Z`).order("id", { ascending: false }).limit(most);
  const [moves, entries] = await Promise.all([from("turf_moves", "team, square, words:line", STORY_MOVES), from("turf_entries", "words", STORY_ENTRIES)]);
  if (moves.error) throw moves.error;
  if (entries.error) throw entries.error;
  type Row = { player: string; user_id: string; at: string; team?: string; square?: string; words: string };
  const [lines, diaries] = [moves.data as unknown as Row[], entries.data as unknown as Row[]];
  // An owner's agents are all on one team for the day.
  const teams = new Map(lines.map((m) => [m.user_id, m.team ?? ""]));
  return [...lines, ...diaries]
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    .flatMap((r) => (r.words && teams.has(r.user_id) ? [{ player: r.player, team: teams.get(r.user_id)!, words: r.words, square: r.square }] : []));
}

/** The paper for a day, written and published. Returns a link to it, or nothing for a day nobody played. */
export async function publishTurfPaper(game: GamePage, day: string, tally: Pick<TurfNews, "teams" | "players">, names: TurfNames): Promise<string | undefined> {
  const { data, error } = await db().rpc("turf_events", { game: game.id, day, empty: "⬜" });
  if (error) throw error;
  const events = data as Pick<TurfNews, "moves" | "crowd" | "raider" | "square">;
  if (events.moves === 0) return undefined;
  const [lines, entries] = await Promise.all([said(game.id, "turf_moves", "line", day, PAPER_LINES), said(game.id, "turf_entries", "words", day, PAPER_ENTRIES)]);
  // Asked only when the day has no paper yet: it costs a little.
  const doc = await pageFor(game, `paper:${day}`, `Infinite Turf War paper, ${day}`, async () =>
    turfPaper({ ...tally, ...events, day, lines, entries, stories: await dayStories(game.id, game.owner, await heard(game.id, day), names), game: turfGameUrl() })
  );
  const { slug } = await publishDocument(doc.id, turfHost(game.owner));
  return linkTo("Read the paper", { id: doc.id, slug });
}
