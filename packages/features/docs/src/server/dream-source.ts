import { createHash } from "node:crypto";
import { supabase } from "@markbase/server/supabase";
import { acceptedMarkdown, archiveRanges, getMarkdown, inDreamFolder, inKnowledge, isTemplate, versionCount, versionText, type DocEvent } from "@markbase/shared/docs";
import { linesOf } from "@markbase/shared/docs/markdown";
import { readDocWithArchive } from "./doc-crdt";
import { daysOpened } from "./doc-reads";
import { takenChanges } from "./dream-changes";
import { conflictsOf, saidToHold } from "./conflicts";
import { dreamFile, dreamPages, filesToRead, isMovedPage, movedOutOfKnowledge, stillInKnowledge } from "./dream-files";
import { getDocument, type DocumentRow } from "./documents";
import { ownerDisplayName } from "./owner-name";
import { searchVault, searchWords } from "./search-vault";
import { olderTimelineEvents, olderTimelineNeed } from "./timeline";
import { getVault } from "./vaults";

// The tools a run of the dream has over its vault: what changed, browse,
// search, read, and what a file said before. They only read. What a run
// writes is in its result, which Markbase saves when it ends (dream.ts).
//
// A run may read the documents in Knowledge and the dream's own pages. That is
// asked anew on every call, so a document made private during a run is refused
// from then on, at an old version too.

export interface DreamSourceEntry {
  /** A document's id, or the dream's own id of a page. */
  id: string;
  kind: "document" | "page";
  title: string;
  /** Where it is in the vault. */
  path: string;
  /** How it begins. */
  opens: string;
  updatedAt: string;
}

/** A file that changed since the last run. `deleted`: a person deleted it. `refused`: it is not the run's to read any more. */
export type DreamSourceChange = (DreamSourceEntry & { state: "changed" }) | { id: string; kind: "document" | "page"; state: "deleted" | "refused" };

export interface DreamSourceFile {
  id: string;
  kind: "document" | "page";
  title: string;
  text: string;
  /** What it says without the changes nobody has accepted yet, when it has some. Not given with a part. */
  acceptedText?: string;
  /** Some of it is a change nobody has accepted yet. Given with a part. */
  unaccepted?: boolean;
  /** For a part: how many lines the whole has. */
  lines?: number;
  /** Names this text, to read it again once the file has changed. */
  version: string;
  updatedAt: string;
  /** The disagreements found on earlier runs that are still open, for a document read whole, as it is now. An empty quote is all of its document, which the other one replaced. `newer`: which document replaced the other, or null when nothing says so. */
  findings?: { id: string; reason: string; quote: string; other: { id: string; quote: string }; newer: "this" | "other" | null }[];
  /** A person said it still holds, after a run had called all of it out of date. */
  holds?: true;
}

export interface DreamSourceAsk {
  /** A version a read gave, or the number of one in its history. Null for the text as it is. */
  version: string | null;
  /** Only these lines, counted from 1. */
  part: { from: number; lines: number } | null;
}

/** Files in one answer. */
const PAGE = 200;
/** Most files a search answers with. */
export const MOST_FOUND = 50;
const OPENS = 300;
/** How far back it counts what agents opened, and how many of them a run is told. */
const USED_DAYS = 30;
const MOST_USED = 10;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const isUuid = (text: string) => UUID.test(text);

const db = () => supabase.schema("docs");

/** What a run is told of these documents, in this order, without the ones it may not read. */
async function entriesOf(vaultId: string, ids: readonly string[]): Promise<Map<string, DreamSourceEntry>> {
  const files = await filesToRead(vaultId, ids);
  const entries = new Map<string, DreamSourceEntry>();
  for (const id of ids) {
    const file = files.get(id);
    // Where a merged page went is the dream's own note, and not a page.
    if (!file || (file.pageId && isMovedPage(file.content_head))) continue;
    entries.set(id, { id: file.pageId ?? id, kind: file.pageId ? "page" : "document", title: titleOf(file), path: file.path, opens: file.content_head.slice(0, OPENS), updatedAt: file.updated_at });
  }
  return entries;
}

const titleOf = (row: Pick<DocumentRow, "title">) => row.title.trim().slice(0, 200) || "Untitled";

/** What changed since the last run, as it was when this one began. `next` is where the rest starts. */
export async function dreamSourceChanges(vaultId: string, after: string | null): Promise<{ files: DreamSourceChange[]; next: string | null }> {
  const data = await takenChanges(vaultId, after, PAGE);
  const ids = data.map((row) => row.doc_id);
  const entries = await entriesOf(vaultId, ids);
  const gone = data.filter((row) => !entries.has(row.doc_id));
  const states = new Map(await Promise.all(gone.map(async (row) => [row.doc_id, await whyGone(vaultId, row.doc_id, row.page_id)] as const)));
  const files = data.map((row): DreamSourceChange => {
    const entry = entries.get(row.doc_id);
    return entry ? { ...entry, state: "changed" } : { id: row.page_id ?? row.doc_id, kind: row.page_id ? "page" : "document", state: states.get(row.doc_id)! };
  });
  return { files, next: data.length < PAGE ? null : ids.at(-1)! };
}

/** The dream's pages. `deleted`: a person deleted it, or it went into another, so its name is not for a new one. `next` is where the rest starts. */
export async function dreamSourcePages(vaultId: string, after: string | null): Promise<{ files: (DreamSourceEntry & { deleted?: true })[]; next: string | null }> {
  const pages = await dreamPages(vaultId, after, PAGE);
  const files = pages.map((p) => ({ id: p.pageId, kind: "page" as const, title: titleOf(p), path: p.path, opens: p.content_head.slice(0, OPENS), updatedAt: p.updated_at, ...((p.deleted || isMovedPage(p.content_head)) && { deleted: true as const }) }));
  return { files, next: pages.length < PAGE ? null : pages.at(-1)!.docId };
}

/** The files in a folder ("" is the vault), with the folders in it, or the files everywhere. `next` is where the rest starts. */
export async function dreamSourceFiles(vaultId: string, folder: string | null, after: string | null): Promise<{ folders: string[]; files: DreamSourceEntry[]; next: string | null }> {
  const inside = folder === null || folder === "" ? folder : `${folder.replace(/^\/+|\/+$/g, "")}/`;
  const { data, error } = await db().rpc("vault_files", { vault: vaultId, folder: inside, after, most: PAGE });
  if (error) throw error;
  const ids = data as string[];
  const files = [...(await entriesOf(vaultId, ids)).values()];
  return { folders: inside === null || after ? [] : await foldersIn(vaultId, inside), files, next: ids.length < PAGE ? null : ids.at(-1)! };
}

/** The folders in a folder that may hold something a run can read. */
async function foldersIn(vaultId: string, inside: string): Promise<string[]> {
  const [vault, { data, error }] = await Promise.all([getVault(vaultId), db().rpc("vault_folders", { vault: vaultId, folder: inside })]);
  if (error) throw error;
  return (data as string[]).filter((name) => (inDreamFolder(`${inside}${name}`) && !isTemplate(`${inside}${name}/`)) || inKnowledge(`${inside}${name}/file.md`, vault?.kind ?? "team"));
}

/** The files closest to some words, closest first. */
export async function searchDreamSource(vaultId: string, text: string, kind: "document" | "page" | null, limit: number): Promise<DreamSourceEntry[]> {
  const words = searchWords(text);
  const dream = kind === null ? null : kind === "page";
  const found: DreamSourceEntry[] = [];
  for (let skip = 0; ; skip += PAGE) {
    const ids = await searchVault(vaultId, words, { dream, skip, most: PAGE });
    // The ones a run may not read are among them, so there may be more to look through.
    found.push(...(await entriesOf(vaultId, ids)).values());
    if (found.length >= limit || ids.length < PAGE) return found.slice(0, limit);
  }
}

/** The documents agents opened on the most days of the last month, the most used first: what a reader most likely comes for. */
export async function dreamSourceUsed(vaultId: string): Promise<(DreamSourceEntry & { days: number })[]> {
  const files = new Map<string, DreamSourceEntry>();
  for (let after: string | null = null; ; ) {
    const part = await dreamSourceFiles(vaultId, null, after);
    for (const file of part.files) if (file.kind === "document") files.set(file.id, file);
    if (part.next === null) break;
    after = part.next;
  }
  const days = await daysOpened([...files.keys()], new Date(Date.now() - USED_DAYS * 86_400_000));
  return [...days]
    .filter(([, n]) => n > 1)
    .sort(([a, m], [b, n]) => n - m || a.localeCompare(b))
    .slice(0, MOST_USED)
    .map(([id, n]) => ({ ...files.get(id)!, days: n }));
}

/** Why a file cannot be read: a person deleted it, or it is not for the run any more. */
async function whyGone(vaultId: string, docId: string, pageId: string | null): Promise<"deleted" | "refused"> {
  if (pageId) return (await dreamFile(vaultId, pageId))?.deleted_at === null ? "refused" : "deleted";
  return (await movedOutOfKnowledge(vaultId, [docId])).length > 0 ? "refused" : "deleted";
}

/** The document a run may read under this id, or why it may not. */
async function fileFor(vaultId: string, id: string): Promise<{ row: DocumentRow; kind: "document" | "page" } | "deleted" | "refused"> {
  if (!isUuid(id)) return "refused";
  const page = await dreamFile(vaultId, id);
  if (page) return page.deleted_at ? "deleted" : { row: page, kind: "page" };
  if ((await stillInKnowledge(vaultId, [id])).has(id)) return { row: (await getDocument(id))!, kind: "document" };
  return whyGone(vaultId, id, null);
}

/** One file. "refused" too when its history does not have the version. */
export async function readDreamSource(vaultId: string, id: string, ask: DreamSourceAsk): Promise<DreamSourceFile | "deleted" | "refused"> {
  const at = await fileFor(vaultId, id);
  if (typeof at === "string") return at;
  const said = await textOf(at.row, ask.version);
  if (!said || (at.kind === "page" && isMovedPage(said.text))) return "refused";
  const { text, acceptedText, version } = said;
  const file = { id, kind: at.kind, title: titleOf(at.row), version, updatedAt: at.row.updated_at };
  if (!ask.part) return { ...file, text, ...(acceptedText === text ? {} : { acceptedText }), ...(at.kind === "document" && ask.version === null && { findings: await openIn(vaultId, id), ...((await saidToHold(id)) && { holds: true as const }) }) };
  const lines = linesOf(text);
  const { from, lines: many } = ask.part;
  return { ...file, text: lines.slice(from - 1, from - 1 + many).join("\n"), lines: lines.length, ...(acceptedText === text ? {} : { unaccepted: true }) };
}

/** What is open about a document. The run may read the other one too: `conflictsOf` gives no others. */
async function openIn(vaultId: string, docId: string): Promise<DreamSourceFile["findings"]> {
  return (await conflictsOf(docId)).filter((c) => c.vaultId === vaultId).map((c) => ({ id: c.id, reason: c.reason, quote: c.mine.quote, other: { id: c.other.docId, quote: c.other.quote }, newer: c.newer }));
}

const fingerprint = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 16);

/**
 * The document's text now, or at `version`. A read names a text by how many
 * versions the document had and its fingerprint: what someone was typing is
 * in no version yet when it is read, and in the next one soon after. Its
 * history names a version by its number alone.
 */
async function textOf(row: DocumentRow, version: string | null): Promise<{ text: string; acceptedText: string; version: string } | null> {
  const [number, print] = version?.split("-") ?? [];
  const wanted = (count: number) => (print ? [Number(number) - 1, Number(number)] : [Number(number)]).filter((i) => i >= 0 && i < count);
  const owner = await ownerDisplayName(row.owner_id);
  return readDocWithArchive(
    row.id,
    row.content,
    (doc, archived) => {
      const text = getMarkdown(doc);
      if (version === null || fingerprint(text) === print) return { text, acceptedText: acceptedMarkdown(doc, owner), version: `${versionCount(doc)}-${fingerprint(text)}` };
      const old = wanted(versionCount(doc)).map((i) => versionText(archived, doc, i)).find((t) => !print || fingerprint(t) === print);
      return old === undefined ? null : { text: old, acceptedText: old, version };
    },
    (doc) => (version === null ? [] : archiveRanges(doc, { texts: wanted(versionCount(doc)) })),
  );
}

/** What happened to a file, oldest first: the newest versions, or the ones before `before`. `older` is where the rest ends. */
export async function dreamSourceHistory(vaultId: string, id: string, before: number): Promise<{ events: DocEvent[]; older?: number } | "deleted" | "refused"> {
  const at = await fileFor(vaultId, id);
  if (typeof at === "string") return at;
  return readDocWithArchive(at.row.id, at.row.content, (doc, archived) => olderTimelineEvents(doc, archived, before), (doc) => olderTimelineNeed(doc, before));
}
