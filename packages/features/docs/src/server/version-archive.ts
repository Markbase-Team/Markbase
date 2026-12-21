import type { Doc as YDoc } from "yjs";
import { supabase } from "@markbase/server/supabase";
import { logFailure } from "@markbase/shared/failure";
import {
  archiveOldVersions,
  archivedCount,
  ArchivedVersionError,
  restore,
  retryingDb,
  snapshot,
  type ArchivedVersion,
  type VersionEntry,
} from "@markbase/shared/docs";

// The server's side of docs.doc_versions: the archive of a document's older
// versions (@markbase/shared/docs version-archive.ts has the rules). This is
// the only code that reads or writes the table. It runs with the secret key;
// who may read a document is answered before it is reached.

const db = () => supabase.schema("docs").from("doc_versions");

/** VERSION_ARCHIVE=off stops archiving. What is archived stays readable either way. */
export function archivingOn(): boolean {
  return process.env.VERSION_ARCHIVE !== "off";
}

interface Row {
  idx: number;
  entry: VersionEntry;
}

/** Write versions to the archive. Writing one again changes nothing: an index, once archived, holds the same entry. */
export async function writeArchive(docId: string, versions: readonly ArchivedVersion[]): Promise<void> {
  if (versions.length === 0) return;
  await retryingDb(`archiving ${versions.length} versions of ${docId}`, async () => {
    const res = await db().upsert(
      versions.map((v) => ({ doc_id: docId, idx: v.index, entry: v.entry })),
      { onConflict: "doc_id,idx", ignoreDuplicates: true },
    );
    return { data: null, error: res.error, status: res.status };
  });
}

/** Rows a page of the archive read asks for: PostgREST answers at most its max-rows, so read in pages. */
const PAGE = 1000;

/** The archived versions of a document below index `below`, oldest first. */
export async function readArchive(docId: string, below: number): Promise<ArchivedVersion[]> {
  const out: ArchivedVersion[] = [];
  while (out.length < below) {
    const from = out.length;
    const rows = await retryingDb(`reading the archived versions of ${docId}`, async () => {
      const res = await db()
        .select("idx, entry")
        .eq("doc_id", docId)
        .gte("idx", from)
        .lt("idx", below)
        .order("idx", { ascending: true })
        .range(0, PAGE - 1);
      return { data: (res.data ?? null) as Row[] | null, error: res.error, status: res.status };
    });
    const page = rows ?? [];
    for (const r of page) out.push({ index: r.idx, entry: r.entry });
    if (page.length < PAGE) break;
  }
  return out;
}

/**
 * Run `run` for a version that may be archived: first with no archive read,
 * and, if that finds the version archived (ArchivedVersionError), again with
 * the archive read up to it. A version still in the CRDT costs no archive read.
 */
export async function withVersion<T>(docId: string, index: number, run: (archived: ArchivedVersion[]) => Promise<T>): Promise<T> {
  try {
    return await run([]);
  } catch (e) {
    if (!(e instanceof ArchivedVersionError)) throw e;
    return run(await readArchive(docId, index + 1));
  }
}

/**
 * A merged state about to be saved, with its oldest versions archived: the
 * state to save instead, or null to save it as it is (archiving off, or a
 * document with no archive and nothing to move). The versions are in the
 * archive before this returns, so a save that then fails leaves them archived
 * and still in the CRDT, which the next save puts right. A failed archive
 * write is logged and the state saved as it is.
 *
 * A document with an archive is always given back re-encoded. A merge works
 * on the bytes of the updates, so a copy saved by a client that has not heard
 * of the archive yet brings the archived versions' bytes back, deleted but
 * not collected; loading the state into a Y.Doc collects them again.
 */
export async function archiveBeforeSave(docId: string, state: Uint8Array): Promise<Uint8Array | null> {
  if (!archivingOn()) return null;
  const doc = restore(state);
  try {
    const archived = archiveOldVersions(doc);
    if (archived.length === 0 && archivedCount(doc) === 0) return null;
    try {
      await writeArchive(docId, archived);
    } catch (e) {
      // The edit matters more than the archive: a document that cannot archive
      // (the table not migrated yet, the database refusing) is saved with its
      // versions where they are, and the next save tries again.
      logFailure("archiving versions", e);
      return null;
    }
    return snapshot(doc);
  } finally {
    doc.destroy();
  }
}
