import { supabase } from "@markbase/server/supabase";
import { logFailure } from "@markbase/shared/failure";
import { acceptedTexts, FIRST_DOC_PATHS, INDEX_PATH, applyAnchoredEdit, checkpoint, getMarkdown, isFilledIn, inPrivate, isPrivate, keepRejected, mapAccepted, inKnowledge, pdfFileOf, readReview, readReviewNote, rejectedOn, setMarkdown, setTracking, sourcesOfChange, splitFrontmatter, TEMPLATE_FOLDER, threeWayMerge, versionCount, withFrontmatterOf, withoutRejected, writeReviewNote, type AnchoredEdit, type RejectedChange, type VaultKind } from "@markbase/shared/docs";
import { collapseToPrimary } from "@markbase/shared/docs/tab-group";
import type { Actor } from "./auth";
import { editDocCrdt, readDocCrdt } from "./doc-crdt";
import { forgetOwnEdit, listedAt } from "./dream-changes";
import { createDocument, deleteDocument, getDocument, pathFollowingTitle, renameDocument, setDocumentPath, type DocumentRow } from "./documents";
import { nudgeDocText } from "./sync-nudges";
import { isTurfWar } from "./turf-war-page";
import { getVault } from "./vaults";

// The only ways a result of the dream is written to a vault.
//
// The dream reads a vault's Knowledge and writes files of its own about what
// is in it.
// What it may do depends on whose document it is:
//
// - Its own files: anything. What it changes on one waits for a person to
//   accept or reject, except on the vault's index. A result names a page of the dream's, never a
//   document, and its file is looked up among the ones the dream made, so
//   there is no way to name any other.
// - A document a person or their agent made, in Knowledge: change a
//   passage, as a tracked change a person can accept or reject (editAsDream). It cannot be renamed,
//   moved, emptied or deleted, because none of those can be rejected.
//
// editAsDream is the one door to people's documents. conflicts.ts goes through
// it to correct a passage another document has overtaken.

/** One page as the dream wrote it. */
export interface DreamPage {
  /** The dream's id for the page. It stays the same when the page is renamed. */
  id: string;
  title: string;
  /** The page's markdown. A page merged into another is a stub that points there. */
  content: string;
  /** Where the file goes in the vault. */
  path: string;
  /** Who made it, when it was not the dream: an agent that saved an answer. */
  by?: Actor;
  /** The file's text the dream worked from. Given one, what a person changed since is kept. */
  base?: string;
  /**
   * Takes out what the page may not say any more, whosever text it is in.
   * `old`: the text is from before the run. Null when nothing else is left.
   */
  clean?: (text: string, old: boolean) => string | null;
  /** Nobody is asked to accept what changes: the vault's index. */
  untracked?: boolean;
}

/** Rows read at a time: they carry their text. */
const BATCH = 200;

/** What became of a page. `trashed`: a person deleted its file, so it was left alone. */
export type SavedDreamPage = { outcome: "created" | "updated" | "unchanged"; docId: string } | { outcome: "trashed" };

/** The version history names the dream, so a person can tell its edits from anyone's. */
const dream = (ownerId: string): Actor => ({ kind: "agent", userId: ownerId, name: "Dream" });

/** The dream's files in a vault, trashed ones included, by page id. */
export async function dreamFiles(vaultId: string): Promise<Map<string, DocumentRow & { deleted_at: string | null }>> {
  const files = new Map<string, DocumentRow & { deleted_at: string | null }>();
  for (let from = 0; ; from += BATCH) {
    const { data, error } = await supabase.schema("docs").from("documents").select("*").eq("vault_id", vaultId).eq("is_dream", true).not("dream_page_id", "is", null).order("id").range(from, from + BATCH - 1);
    if (error) throw error;
    const rows = data as (DocumentRow & { deleted_at: string | null })[];
    for (const row of rows) files.set(row.dream_page_id!, row);
    if (rows.length < BATCH) return files;
  }
}

/** Did the dream write this document? */
export const isByDream = (doc: { is_dream?: boolean }): boolean => doc.is_dream === true;

/** Is this document the file of that page of the dream? */
export const isFileOf = (doc: Pick<DocumentRow, "dream_page_id">, pageId: string): boolean => doc.dream_page_id === pageId;

type Placed = Pick<DocumentRow, "id" | "path" | "tab_group_id" | "position" | "created_at">;

/** Where each document is, by its id. A second tab has no place of its own: it is where its document is. */
function placesOf(rows: readonly Placed[]): Map<string, Placed> {
  const primary = new Map(collapseToPrimary(rows).map((row) => [row.tab_group_id, row]));
  return new Map(rows.map((row) => [row.id, primary.get(row.tab_group_id)!]));
}

/** The same for documents read without the rest of their tabs. */
async function placesInDatabase(rows: readonly Placed[]): Promise<Map<string, Placed>> {
  const tabs: (Placed & { deleted_at: string | null })[] = [];
  const groups = [...new Set(rows.map((r) => r.tab_group_id))];
  for (let i = 0; i < groups.length; i += BATCH) {
    const { data, error } = await supabase.schema("docs").from("documents").select("id, path, tab_group_id, position, created_at, deleted_at").in("tab_group_id", groups.slice(i, i + BATCH));
    if (error) throw error;
    tabs.push(...(data as typeof tabs));
  }
  // One in the trash is where it was.
  const places = new Map([...placesOf(rows), ...placesOf(tabs.filter((t) => t.deleted_at === null))]);
  // The tab that said where the document is may be the one in the trash. What was private stays so.
  const wasPrivate = new Map(tabs.filter((t) => t.deleted_at !== null && inPrivate(t.path)).map((t) => [t.tab_group_id, t.path]));
  for (const [id, place] of places) if (place.path === null && wasPrivate.has(place.tab_group_id)) places.set(id, { ...place, path: wasPrivate.get(place.tab_group_id)! });
  return places;
}

/** Whose a vault is, which decides what in it is Knowledge. One that is gone has none: a team's is the stricter. */
const kindOf = async (vaultId: string | null): Promise<VaultKind> => (vaultId && (await getVault(vaultId))?.kind) || "team";

/** The documents the dream reads: a person's, in the vault's Knowledge, and not in the trash. */
export async function documentsToDream(vaultId: string): Promise<DocumentRow[]> {
  const kind = await kindOf(vaultId);
  const found: DocumentRow[] = [];
  for (let from = 0; ; from += BATCH) {
    const { data, error } = await supabase.schema("docs").from("documents").select("*").eq("vault_id", vaultId).eq("is_dream", false).is("deleted_at", null).order("id").range(from, from + BATCH - 1);
    if (error) throw error;
    found.push(...(data as DocumentRow[]));
    if (data.length < BATCH) break;
  }
  // A document with no path of its own may be the rest of one whose first tab is in the trash.
  const places = placesOf(found);
  const unplaced = found.filter((row) => places.get(row.id)!.path === null);
  if (unplaced.length > 0) for (const [id, place] of await placesInDatabase(unplaced)) places.set(id, place);
  return found.filter((row) => inKnowledge(places.get(row.id)!.path, kind));
}

/** The files people laid out for the dream to fill in, in order of their path. dream-templates.ts does the rest. */
export async function templateRows(vaultId: string): Promise<(Pick<DocumentRow, "id" | "title" | "content"> & { path: string })[]> {
  const { data, error } = await supabase.schema("docs").from("documents").select("id, title, path, content").eq("vault_id", vaultId).eq("is_dream", false).is("deleted_at", null).like("path", `${TEMPLATE_FOLDER}/%`).order("path");
  if (error) throw error;
  return data.filter((d) => isFilledIn(d.path));
}

/** Of these places in a vault, the ones where a person has a document of their own. */
export async function placesTaken(vaultId: string, paths: readonly string[]): Promise<Set<string>> {
  if (paths.length === 0) return new Set();
  const { data, error } = await supabase.schema("docs").from("documents").select("path").eq("vault_id", vaultId).eq("is_dream", false).is("deleted_at", null).in("path", paths);
  if (error) throw error;
  return new Set(data.map((d) => d.path as string));
}

/** The documents of one person's that were deleted from a vault, newest first. */
export async function trashedDocuments(vaultId: string, ownerId: string, limit: number): Promise<(Placed & Pick<DocumentRow, "title"> & { deleted_at: string })[]> {
  const { data, error } = await supabase
    .schema("docs")
    .from("documents")
    .select("id, title, path, tab_group_id, position, created_at, deleted_at")
    .eq("vault_id", vaultId)
    .eq("owner_id", ownerId)
    .eq("is_dream", false)
    .not("deleted_at", "is", null)
    .order("deleted_at", { ascending: false })
    .order("id")
    .limit(limit);
  if (error) throw error;
  return data;
}

/** Did the dream take a page away from this place in the vault since then? */
export async function removedDreamPage(vaultId: string, path: string, since: Date): Promise<boolean> {
  const { data, error } = await supabase
    .schema("docs")
    .from("documents")
    .select("id")
    .eq("vault_id", vaultId)
    .eq("path", path)
    .eq("is_dream", true)
    .gte("deleted_at", since.toISOString())
    .limit(1);
  if (error) throw error;
  return data.length > 0;
}

/** Whether the dream wrote a document, and where it is in whose vault, which says whether the dream reads it. */
export async function docDreamOf(docId: string): Promise<{ written: boolean; id: string; path: string; kind: VaultKind; author: string; vault: string | null }> {
  const { data, error } = await supabase.schema("docs").from("documents").select("*").eq("id", docId).single();
  if (error) throw error;
  const row = data as DocumentRow;
  const { id, path } = (await placesInDatabase([row])).get(docId)!;
  return { written: row.is_dream, id, path: path ?? pathFollowingTitle(null, row.title), kind: await kindOf(row.vault_id), author: row.owner_id, vault: row.vault_id };
}

/** Would this document at this path be one its vault's team cannot open? A file of the dream's is theirs anywhere but in Private. */
export function hiddenFromTeam(doc: Pick<DocumentRow, "is_dream">, path: string | null): boolean {
  return isPrivate(path, doc.is_dream ? "personal" : "team");
}

/** Which of these documents are not this vault's Knowledge any more: a person moved them out. */
export async function movedOutOfKnowledge(vaultId: string, docIds: string[]): Promise<string[]> {
  const { data, error } = await supabase.schema("docs").from("documents").select("id, path, tab_group_id, position, created_at, vault_id").in("id", docIds).eq("is_dream", false);
  if (error) throw error;
  const rows = data as (Placed & { vault_id: string | null })[];
  const [places, kind] = await Promise.all([placesInDatabase(rows), kindOf(vaultId)]);
  return rows.filter((d) => d.vault_id !== vaultId || !inKnowledge(places.get(d.id)!.path, kind)).map((d) => d.id);
}

/** Of these documents, the ones the vault's dream reads now, with where each is. */
export async function stillInKnowledge(vaultId: string, docIds: string[]): Promise<Map<string, string>> {
  const { data, error } = await supabase.schema("docs").from("documents").select("id, title, path, tab_group_id, position, created_at").eq("vault_id", vaultId).in("id", docIds).eq("is_dream", false).is("deleted_at", null);
  if (error) throw error;
  if (data.length === 0) return new Map();
  const [places, kind] = await Promise.all([placesInDatabase(data as Placed[]), kindOf(vaultId)]);
  const read = data.filter((d) => inKnowledge(places.get(d.id)!.path, kind));
  return new Map(read.map((d) => [d.id as string, places.get(d.id)!.path ?? pathFollowingTitle(null, d.title)]));
}

/** Is there anything in a vault for a dream to read, besides what an account arrives with? */
export async function hasFilesToDream(vaultId: string): Promise<boolean> {
  for (let from = 0; ; from += BATCH) {
    const { data, error } = await supabase.schema("docs").from("documents").select("id, path").eq("vault_id", vaultId).eq("is_dream", false).is("deleted_at", null).order("id").range(from, from + BATCH - 1);
    if (error) throw error;
    const own = data.filter((d) => !FIRST_DOC_PATHS.includes(d.path)).map((d) => d.id);
    if (own.length > 0 && (await stillInKnowledge(vaultId, own)).size > 0) return true;
    if (data.length < BATCH) return false;
  }
}

/** What a list says of a file the dream may read. */
export interface FileToRead {
  title: string;
  path: string;
  /** How its text begins. */
  content_head: string;
  updated_at: string;
  /** The dream's own id of it, when it is one of its pages. */
  pageId: string | null;
}

/** Of these documents, the ones a run of the dream may read now: the vault's Knowledge, and its own pages. */
export async function filesToRead(vaultId: string, docIds: readonly string[]): Promise<Map<string, FileToRead>> {
  if (docIds.length === 0) return new Map();
  const { data, error } = await supabase.schema("docs").from("documents").select("id, title, path, updated_at, is_dream, dream_page_id, content_head").eq("vault_id", vaultId).is("deleted_at", null).in("id", docIds);
  if (error) throw error;
  const places = await stillInKnowledge(vaultId, data.filter((d) => !d.is_dream).map((d) => d.id));
  return new Map(
    data.flatMap(({ id, title, path, updated_at, is_dream, dream_page_id, content_head }) => {
      const place = is_dream ? dream_page_id && (path ?? pathFollowingTitle(null, title)) : places.get(id);
      return place ? [[id as string, { title, path: place, content_head, updated_at, pageId: is_dream ? dream_page_id : null }]] : [];
    }),
  );
}

/**
 * Did any of these documents go away from the dream since `since`? One that a
 * person deleted, when it was in Knowledge. One that was moved to Private or to
 * another vault only when a page still says something from it: of any other,
 * the dream may never have read a word.
 */
export async function wentAway(vaultId: string, docIds: readonly string[], since: string): Promise<boolean> {
  if (docIds.length === 0) return false;
  const { data, error } = await supabase.schema("docs").from("documents").select("id, path, tab_group_id, position, created_at, deleted_at, vault_id, is_dream").in("id", docIds);
  if (error) throw error;
  const rows = data as (Placed & { deleted_at: string | null; vault_id: string | null; is_dream: boolean })[];
  const deleted = rows.filter((d) => !d.is_dream && d.vault_id === vaultId && d.deleted_at !== null);
  const [places, kind] = await Promise.all([placesInDatabase(deleted), kindOf(vaultId)]);
  // One that was made and deleted since is no change.
  if (deleted.some((d) => Date.parse(d.created_at) < Date.parse(since) && inKnowledge(places.get(d.id)!.path, kind))) return true;
  const settled = new Set([...deleted, ...rows.filter((d) => d.is_dream)].map((d) => d.id));
  const elsewhere = docIds.filter((id) => !settled.has(id));
  if (elsewhere.length === 0) return false;
  const pages = [...(await dreamFiles(vaultId)).values()].filter((f) => f.deleted_at === null);
  return pages.some((p) => elsewhere.some((id) => p.content.includes(`](${id})`)));
}

/** The dream's pages, trashed ones included, in order of their document's id, from `after` on. */
export async function dreamPages(vaultId: string, after: string | null, limit: number): Promise<{ docId: string; pageId: string; title: string; path: string; content_head: string; updated_at: string; deleted: boolean }[]> {
  let query = supabase.schema("docs").from("documents").select("id, dream_page_id, title, path, content_head, updated_at, deleted_at").eq("vault_id", vaultId).eq("is_dream", true).not("dream_page_id", "is", null).order("id").limit(limit);
  if (after) query = query.gt("id", after);
  const { data, error } = await query;
  if (error) throw error;
  return data.map(({ id, dream_page_id, title, path, content_head, updated_at, deleted_at }) => ({ docId: id, pageId: dream_page_id, title, path: path ?? pathFollowingTitle(null, title), content_head, updated_at, deleted: deleted_at !== null }));
}

/** Every page of the dream's that is not in the trash, in order of its path. `moved`: merged into another, so its file only says where it went. */
export async function livePages(vaultId: string): Promise<(Omit<Awaited<ReturnType<typeof dreamPages>>[number], "deleted" | "content_head"> & { moved: boolean })[]> {
  const pages: Awaited<ReturnType<typeof dreamPages>> = [];
  for (let after: string | null = null; ; after = pages.at(-1)!.docId) {
    const some = await dreamPages(vaultId, after, BATCH);
    pages.push(...some);
    if (some.length < BATCH) break;
  }
  return pages
    .filter((p) => !p.deleted)
    .map(({ docId, pageId, title, path, updated_at, content_head }) => ({ docId, pageId, title, path, updated_at, moved: isMovedPage(content_head ?? "") }))
    // The index says where to look, so it comes first.
    .sort((a, b) => Number(b.path === INDEX_PATH) - Number(a.path === INDEX_PATH) || a.path.localeCompare(b.path));
}

/** The dream's file for a page, a trashed one included. */
export async function dreamFile(vaultId: string, pageId: string): Promise<(DocumentRow & { deleted_at: string | null }) | null> {
  const { data, error } = await supabase
    .schema("docs")
    .from("documents")
    .select("*")
    .eq("vault_id", vaultId)
    .eq("dream_page_id", pageId)
    .eq("is_dream", true)
    .maybeSingle();
  if (error) throw error;
  return data as (DocumentRow & { deleted_at: string | null }) | null;
}

/** What the file of a page that was merged into another says. */
export const movedPage = (slug: string) => `This page moved to [[${slug}]].`;
export const isMovedPage = (text: string) => /^This page moved to \[\[[^\]]+\]\]\.$/.test(text.trim());

/** From here on what the dream changes on this page is a revision. Pages were kept without for a while; one a person turned off since stays off. */
function trackPage(doc: Parameters<typeof setTracking>[0]): void {
  if (readReviewNote(doc, "tracked") !== null) return;
  if (versionCount(doc) === 0) checkpoint(doc, {});
  if (readReview(doc)?.tracking === false) setTracking(doc, true);
  writeReviewNote(doc, "tracked", "yes");
}

/** Of what people rejected on a page, what still stands: nothing the change rests on has changed since. */
async function stillRejected(rejected: readonly RejectedChange[]): Promise<RejectedChange[]> {
  const sources = [...new Set(rejected.flatMap(sourcesOfChange))];
  if (sources.length === 0) return [...rejected];
  const { data, error } = await supabase.schema("docs").from("documents").select("id, updated_at").in("id", sources);
  if (error) throw error;
  const changed = new Map(data.map((d) => [d.id as string, Date.parse(d.updated_at)]));
  return rejected.filter((r) => sourcesOfChange(r).every((id) => (changed.get(id) ?? 0) <= Date.parse(r.at)));
}

/** Everything a page's file keeps of what was on it: its text, what was accepted of it, and what was rejected. */
export async function textsKept(file: Pick<DocumentRow, "id" | "content">): Promise<string[]> {
  return readDocCrdt(file.id, file.content, (doc) => [getMarkdown(doc), ...acceptedTexts(doc), ...rejectedOn(doc).flatMap((r) => [r.was ?? "", r.now ?? ""])]);
}

/** Write a page to its file, made the first time. What changes on one that is there waits for a person to accept or reject. */
export async function saveDreamPage(vaultId: string, page: DreamPage): Promise<SavedDreamPage> {
  const file = await dreamFile(vaultId, page.id);
  if (file?.deleted_at) return { outcome: "trashed" };

  if (!file) {
    const vault = await getVault(vaultId);
    if (!vault) throw new Error("Vault not found");
    const made = await createDocument({
      title: page.title,
      content: page.content,
      owner_id: vault.owner_id,
      by: page.by ?? dream(vault.owner_id),
      path: page.path,
      vault_id: vaultId,
      dream_page_id: page.id,
    });
    return { outcome: "created", docId: made.id };
  }

  const renamed = file.title !== page.title;
  const moved = file.path !== page.path;
  if (renamed) await renameDocument(file.id, page.title);
  if (moved) await setDocumentPath(file.id, page.path);
  // Where a person and the dream changed the same lines, the person's stand: the next run is sent them.
  const rejected = await stillRejected(await readDocCrdt(file.id, file.content, rejectedOn));
  const next = (now: string) => {
    const merged = page.base === undefined ? { conflict: false, text: page.content } : threeWayMerge(page.base, now, page.content);
    const text = merged.conflict ? now : withoutRejected(now, merged.text, rejected);
    return page.clean ? (page.clean(text, merged.conflict || text !== merged.text) ?? page.content) : text;
  };
  const clean = (text: string) => page.clean?.(text, true) ?? "";
  const hides = page.clean !== undefined && (await textsKept(file)).some((text) => clean(text) !== text);
  const edited = hides || (await readDocCrdt(file.id, file.content, (doc) => next(getMarkdown(doc)) !== getMarkdown(doc)));
  if (edited) {
    await editDocCrdt(file.id, file.content, { actor: dream(file.owner_id) }, (doc) => {
      const text = next(getMarkdown(doc));
      if (page.untracked) setTracking(doc, false);
      else trackPage(doc);
      if (hides) {
        mapAccepted(doc, clean);
        keepRejected(doc, rejectedOn(doc).filter((r) => [r.was, r.now].every((t) => t === null || clean(t) === t)));
      }
      setMarkdown(doc, text);
    });
  }
  return { outcome: renamed || moved || edited ? "updated" : "unchanged", docId: file.id };
}

/** Move a page's file to the trash. False when the page has no file there to delete. */
export async function deleteDreamPage(vaultId: string, pageId: string): Promise<boolean> {
  const file = await dreamFile(vaultId, pageId);
  if (!file || file.deleted_at) return false;
  await deleteDocument(file.id);
  return true;
}

/**
 * What became of a change to a person's document. When it was not made:
 * - `not_found`: no document of a person's with that id in the vault's Knowledge.
 * - `moved_on`: the passage is not in the text any more.
 * - `not_tracked`: nobody could reject it. It is a PDF, or track changes is off, or it
 *   changes the front matter, which track changes does not cover.
 * - `empties`: it would leave the document with no text.
 */
export type DreamEdit = "edited" | "not_found" | "moved_on" | "not_tracked" | "empties";

/** A change that is not made. Thrown inside the edit, so that nothing is saved. */
class Refused extends Error {
  readonly outcome: DreamEdit;
  constructor(outcome: DreamEdit) {
    super(outcome);
    this.outcome = outcome;
  }
}

/** Make an edit the next run need not hear of: the document stays where it was on its list, unless a person changed it too. `edit` answers the text before and after. */
export async function asNoNews<T extends { before: string; after: string }>(row: DocumentRow, edit: () => Promise<T>): Promise<T> {
  const vaultId = row.vault_id;
  const listed = vaultId && (await listedAt(vaultId, row.id));
  const made = await edit();
  if (!vaultId || !listed || made.before !== row.content) return made;
  try {
    await forgetOwnEdit(vaultId, row.id, listed, async () => {
      const now = await getDocument(row.id);
      return now?.content === made.after && now.title === row.title && now.path === row.path;
    });
  } catch (e) {
    // The edit is made. At worst the next run reads the document once more.
    logFailure("taking an edit off the dream's list", e);
  }
  return made;
}

/** Change a passage of a person's document. It takes effect at once and stays a revision until someone accepts or rejects it. `label` names the version in its history. The next run is not told of it, unless a person changed the document too. */
export async function editAsDream(vaultId: string, docId: string, edit: AnchoredEdit, label?: string): Promise<DreamEdit> {
  const row = await getDocument(docId);
  if (!row || row.vault_id !== vaultId || row.is_dream || isTurfWar(docId) || !inKnowledge((await placesInDatabase([row])).get(docId)!.path, await kindOf(vaultId))) return "not_found";
  try {
    await asNoNews(row, async () => (await editDocCrdt(docId, row.content, { actor: dream(row.owner_id), ...(label && { label }) }, (doc) => {
      // A document's first version is never a revision, so the text as it was must be one before the dream's.
      if (versionCount(doc) === 0) checkpoint(doc, {});
      if (readReview(doc)?.tracking === false) throw new Refused("not_tracked");
      const before = getMarkdown(doc);
      if (pdfFileOf(before)) throw new Refused("not_tracked");
      try {
        applyAnchoredEdit(doc, edit);
      } catch (e) {
        if (e instanceof Error && /anchor not found/i.test(e.message)) throw new Refused("moved_on");
        throw e;
      }
      const after = getMarkdown(doc);
      if (withFrontmatterOf(after, before) !== after) throw new Refused("not_tracked");
      if (!splitFrontmatter(after).body.trim()) throw new Refused("empties");
      return { before, after };
    })).result);
    await nudgeDocText(docId);
    return "edited";
  } catch (e) {
    if (e instanceof Refused) return e.outcome;
    throw e;
  }
}
