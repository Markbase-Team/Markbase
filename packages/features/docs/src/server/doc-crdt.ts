import type { Doc as YDoc } from "yjs";
import {
  accountOf,
  type ArchivedVersion,
  type ArchiveRange,
  checkpoint,
  createDoc,
  getMarkdown,
  recordEdits,
  restore,
  snapshot,
  unrecordedEdits,
  versionCount,
  type VersionCredit,
} from "@markbase/shared/docs";
import type { Actor } from "./auth";
import { mirrorDocContent } from "./documents";
import { ownerDisplayName } from "./owner-name";
import { indexDocProperties } from "./properties";
import { broadcastCrdt, loadCrdtSnapshot, saveCrdtSnapshot } from "./crdt-store";
import { readArchive } from "./version-archive";

// The external agent HTTP API edits the SAME CRDT Y.Doc the browser editor and
// the vault daemon sync — so agent edits and human edits converge (roadmap F1).
// These helpers open a document's CRDT server-side: they load the `doc_crdt`
// snapshot, seeding an in-memory Y.Doc from the row's markdown when the cloud is
// still empty (a doc created via `POST /docs` has a row but no snapshot yet —
// the same rule the browser and VaultSync use). Reads derive from the CRDT;
// writes persist a MERGED snapshot (so a concurrent human edit is never
// clobbered), nudge live clients, and mirror the new markdown to Postgres.

/**
 * Open the doc's CRDT, run `fn` against it, and close — read-only. No snapshot is
 * written, so an unseeded doc is simply derived from `seedMarkdown` (its row
 * content); the first WRITE is what seeds the cloud CRDT.
 */
export async function readDocCrdt<T>(
  docId: string,
  seedMarkdown: string,
  fn: (doc: YDoc) => T
): Promise<T> {
  const existing = await loadCrdtSnapshot(docId);
  const doc = existing ? restore(existing.state) : createDoc(seedMarkdown);
  try {
    return fn(doc);
  } finally {
    doc.destroy();
  }
}

/**
 * readDocCrdt for a reader of old versions: `fn` gets, with the doc, the rows
 * of the archive (version-archive.ts) that `need(doc)` names — archiveRanges
 * says which a reader needs, each from a keyframe, so a reader reads the
 * versions it uses and never the whole archive. Nothing is read when it names
 * none, so a document with all its history in its CRDT costs one read.
 */
export async function readDocWithArchive<T>(
  docId: string,
  seedMarkdown: string,
  fn: (doc: YDoc, archived: ArchivedVersion[]) => T,
  need: (doc: YDoc) => ArchiveRange[]
): Promise<T> {
  const existing = await loadCrdtSnapshot(docId);
  const doc = existing ? restore(existing.state) : createDoc(seedMarkdown);
  try {
    const ranges = need(doc);
    return fn(doc, ranges.length > 0 ? await readArchive(docId, ranges) : []);
  } finally {
    doc.destroy();
  }
}

export type EditResult<T> = { result: T; markdown: string };

/** Who is writing through the seam, and what to call the version they leave. */
export interface Writer {
  actor: Actor;
  /** A name for the version in history ("Created", "Restored version 3"). */
  label?: string;
}

/**
 * Who a version written through the API is credited to. An agent's edit is
 * credited as an agent's ("Jessie's Claude"), so history and line credit
 * show it as one; a person's edit, to the person.
 */
export function versionCredit(actor: Actor): VersionCredit {
  if (actor.kind !== "agent") return { author: actor.name };
  // Whose agent and which tool, apart — the shape an agent's hook records, so
  // "Jessie's Claude" is one writer however the edit arrived. An agent that
  // did not say which tool it is, is "agent".
  if (actor.agent) return { author: actor.agent.owner, agents: [actor.agent.tool ?? "agent"] };
  return { agents: [actor.name] };
}

/**
 * The person an actor works for, by the name versions credit them with: whose
 * revisions these are. An agent reads and reviews as its owner would.
 */
export async function personOf(actor: Actor): Promise<string> {
  if (actor.kind !== "agent") return actor.name;
  return actor.agent?.owner ?? ownerDisplayName(actor.userId);
}

/**
 * Open the doc's CRDT, run `fn` (which MUTATES the Y.Doc — e.g. `setMarkdown`,
 * `restoreVersion`), record what it changed as a version in `by`'s name, then
 * persist and broadcast.
 *
 * The version is cut HERE, not by the caller. Every content change the API
 * makes passes through this function, so this is the one place that can
 * promise none goes unrecorded — and a handler that forgets is a handler that
 * credits the next viewer's idle ticker with an agent's work (that is how a
 * document Codex created came to read as the person's). A caller may still
 * record earlier inside `fn` when it needs the version's index; the seam then
 * finds nothing new to say. What gets a version: a change `fn` made, or the
 * first write to a document that has none — creation is a write of nothing
 * onto the seed, and the seed is the creator's.
 *
 * The save is a merge with a compare-and-swap (crdt-store.ts), so anything
 * persisted since we opened — a human edit that landed mid-request — is kept,
 * and two edits racing each other both land. The Realtime broadcast is
 * best-effort; live clients also reconcile from the snapshot on their next
 * load, so a missed broadcast only delays convergence, never loses the edit.
 */
export async function editDocCrdt<T>(
  docId: string,
  seedMarkdown: string,
  by: Writer,
  fn: (doc: YDoc) => T
): Promise<EditResult<T>> {
  const existing = await loadCrdtSnapshot(docId);
  const doc = existing ? restore(existing.state) : createDoc(seedMarkdown);
  try {
    const before = getMarkdown(doc);
    const count = versionCount(doc);
    const typed = unrecordedEdits(doc);
    const result = fn(doc);
    if (versionCount(doc) === 0 || getMarkdown(doc) !== before) {
      // Text typed a moment ago has no version yet: it is its writer's, not `by`'s.
      if (versionCount(doc) === count) recordEdits(doc, typed);
      checkpoint(doc, { ...versionCredit(by.actor), ...(by.label === undefined ? {} : { label: by.label }) });
    }
    const saved = await saveCrdtSnapshot(docId, snapshot(doc), { account: accountOf(by.actor) });
    // Awaited: this runs in a request handler on a serverless runtime, and a
    // function that returns while the broadcast is still in flight may be
    // frozen before it leaves. Never rejects — publish reports its own
    // failures — so the edit, already saved, is answered either way. The whole
    // merged state goes out, not just the delta: a peer that missed an earlier
    // broadcast catches up from this one.
    if (saved.changed) await broadcastCrdt(docId, saved.state);
    const markdown = getMarkdown(doc);
    // Keep the row's searchable copy and the property index in step (the CRDT
    // is the truth; these are derived from it).
    await mirrorDocContent(docId, markdown);
    await indexPropertiesQuietly(docId, markdown);
    return { result, markdown };
  } finally {
    doc.destroy();
  }
}

/**
 * Change a document's comments, which live in its CRDT beside the text. Not
 * editDocCrdt: the text is as it was, so there is no version to record and
 * nothing to index. Whoever has the document open sees it at once.
 */
export async function changeDocComments<T>(docId: string, seedMarkdown: string, by: Actor, fn: (doc: YDoc) => T): Promise<T> {
  const existing = await loadCrdtSnapshot(docId);
  const doc = existing ? restore(existing.state) : createDoc(seedMarkdown);
  try {
    const result = fn(doc);
    const saved = await saveCrdtSnapshot(docId, snapshot(doc), { account: accountOf(by) });
    if (saved.changed) await broadcastCrdt(docId, saved.state);
    return result;
  } finally {
    doc.destroy();
  }
}

/**
 * Index a document's properties after its text was saved. A failure here is
 * logged, not thrown: the edit itself is already saved, and the index is a
 * copy the next save (or the backfill) puts right.
 */
export async function indexPropertiesQuietly(docId: string, markdown: string): Promise<void> {
  try {
    await indexDocProperties(docId, markdown);
  } catch (e) {
    console.error(`[properties] ${docId}:`, e instanceof Error ? e.message : e);
  }
}
