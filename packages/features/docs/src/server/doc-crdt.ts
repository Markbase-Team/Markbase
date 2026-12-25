import * as Y from "yjs";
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
import { refNames } from "@markbase/shared/asset-refs";
import { afterLostRace, broadcastCrdt, loadCrdtSnapshot, SAVE_ATTEMPTS, saveCrdtSnapshot, type CrdtSaveResult } from "./crdt-store";
import { InTurn } from "./in-turn";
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
 *
 * Readers of one document who ask while it is being opened share the next
 * opening (in-turn.ts): the snapshot each is given was loaded after it asked.
 * The Y.Doc is theirs together, so `fn` must not change it, and what `fn`
 * works out from the document alone is worked out once (`oncePerDoc`).
 */
export function readDocCrdt<T>(docId: string, seedMarkdown: string, fn: (doc: YDoc) => T): Promise<T> {
  return new Promise((resolve, reject) => {
    reads.add(docId, { seedMarkdown, fn, done: resolve as (r: unknown) => void, failed: reject });
  });
}

interface Read {
  seedMarkdown: string;
  fn: (doc: YDoc) => unknown;
  done: (result: unknown) => void;
  failed: (why: unknown) => void;
}

/** The most readers one opening serves. */
const READS_AT_ONCE = 200;

const reads = new InTurn<Read>(async (docId, batch) => {
  let doc: YDoc | null = null;
  try {
    const existing = await loadCrdtSnapshot(docId);
    doc = existing ? restore(existing.state) : createDoc(batch[0].seedMarkdown);
    for (const { fn, done, failed } of batch) {
      try {
        done(fn(doc));
      } catch (why) {
        failed(why);
      }
    }
  } catch (why) {
    for (const { failed } of batch) failed(why);
  } finally {
    doc?.destroy();
  }
}, READS_AT_ONCE);

/** `work`, done once for each Y.Doc however many readers share it. For what depends on nothing but the document. */
export function oncePerDoc<T>(work: (doc: YDoc) => T): (doc: YDoc) => T {
  const results = new WeakMap<YDoc, { value: T }>();
  return (doc) => {
    let hit = results.get(doc);
    if (!hit) results.set(doc, (hit = { value: work(doc) }));
    return hit.value;
  };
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
 * Edits of one document that arrive together are saved together (in-turn.ts),
 * each made on the text the one before it left and recorded as its own writer's
 * version. So `fn` sees the newest text, and may run again: when it was made on
 * a snapshot someone else has since replaced, the edits are made again on that
 * one. It must change nothing but the Y.Doc it is given.
 *
 * The Realtime broadcast is best-effort; live clients also reconcile from the
 * snapshot when they find they missed something, so a missed broadcast only
 * delays convergence, never loses the edit.
 */
export function editDocCrdt<T>(
  docId: string,
  seedMarkdown: string,
  by: Writer,
  fn: (doc: YDoc) => T
): Promise<EditResult<T>> {
  return new Promise((resolve, reject) => {
    edits.add(docId, {
      seedMarkdown,
      by,
      fn,
      done: resolve as (r: EditResult<unknown>) => void,
      failed: reject,
    });
  });
}

/** An edit waiting its turn. */
interface Edit {
  seedMarkdown: string;
  by: Writer;
  fn: (doc: YDoc) => unknown;
  done: (result: EditResult<unknown>) => void;
  failed: (why: unknown) => void;
}

/** The most edits one save carries. */
const EDITS_AT_ONCE = 100;

const edits = new InTurn<Edit>(saveEdits, EDITS_AT_ONCE);

/** Make these edits, save them, and tell each how it went. Never rejects. */
async function saveEdits(docId: string, batch: Edit[]): Promise<void> {
  let left = batch;
  try {
    for (let lost = 0; left.length > 0; ) {
      const existing = await loadCrdtSnapshot(docId);
      const made = makeEdits(existing?.state ?? null, left);
      try {
        for (const { edit, why } of made.refused) edit.failed(why);
        left = left.filter((e) => !made.refused.some((r) => r.edit === e));
        if (made.done.length === 0) continue;
        // Whose save it is only matters for the images it changes, and edits
        // that change them are never saved with another account's (makeEdits).
        const by = { account: accountOf(made.done[0].edit.by.actor) };
        const saved =
          (await saveCrdtSnapshot(docId, snapshot(made.doc), by, existing)) ?? (await alreadySaved(docId, made.doc));
        if (saved === null) {
          if (++lost >= SAVE_ATTEMPTS) throw new Error(`saving the snapshot for ${docId}: lost the race ${lost} times`);
          await afterLostRace(lost);
          continue;
        }
        // Saved: whatever fails from here on, these edits are not made again.
        left = left.filter((e) => !made.done.some((d) => d.edit === e));
        try {
          await tellAndMirror(docId, saved, getMarkdown(made.doc));
          for (const { edit, result, markdown } of made.done) edit.done({ result, markdown });
        } catch (e) {
          for (const { edit } of made.done) edit.failed(e);
        }
      } finally {
        made.doc.destroy();
      }
    }
  } catch (e) {
    for (const edit of left) edit.failed(e);
  }
}

/**
 * After a save that found the snapshot replaced: was it replaced by this very
 * save? One whose answer was lost on the way is sent again (retryingDb) and
 * then loses to itself, and its edits must not be made a second time.
 */
async function alreadySaved(docId: string, doc: YDoc): Promise<CrdtSaveResult | null> {
  const stored = await loadCrdtSnapshot(docId);
  if (!stored) return null;
  const held = Y.decodeStateVector(Y.encodeStateVectorFromUpdate(stored.state)).get(doc.clientID) ?? 0;
  const ours = Y.getState(doc.store, doc.clientID);
  return ours > 0 && held >= ours ? { version: stored.version, changed: true, delta: null, state: stored.state } : null;
}

interface MadeEdits {
  /** The document with the edits in `done`. */
  doc: YDoc;
  done: { edit: Edit; result: unknown; markdown: string }[];
  /** The edits that threw. An edit in neither list is for the next save. */
  refused: { edit: Edit; why: unknown }[];
}

/**
 * Make each edit in turn on the snapshot. One that throws is refused alone, and
 * leaves nothing of itself behind: if it had already changed the document, the
 * others are made again without it.
 */
function makeEdits(state: Uint8Array | null, batch: Edit[]): MadeEdits {
  const accounts = new Set(batch.map((e) => accountOf(e.by.actor)));
  const refused: MadeEdits["refused"] = [];
  let todo = batch;
  for (;;) {
    const doc = state ? restore(state) : createDoc(batch[0].seedMarkdown);
    const done: MadeEdits["done"] = [];
    let touched = false;
    doc.on("update", () => (touched = true));
    const again = (next: Edit[]): void => {
      todo = next;
      doc.destroy();
    };
    let restart = false;
    for (const [i, edit] of todo.entries()) {
      touched = false;
      const before = getMarkdown(doc);
      let result: unknown;
      try {
        result = makeEdit(doc, edit);
      } catch (why) {
        refused.push({ edit, why });
        if (!touched) continue;
        again(todo.filter((e) => e !== edit));
        restart = true;
        break;
      }
      const markdown = getMarkdown(doc);
      if (accounts.size > 1 && todo.length > 1 && changesImages(before, markdown)) {
        // Saved on its own, in its own account's name: the ones before it now, it next.
        again(i === 0 ? [edit] : todo.slice(0, i));
        restart = true;
        break;
      }
      done.push({ edit, result, markdown });
    }
    if (!restart) return { doc, done, refused };
    // What was refused is refused once: it is not in `todo` any more, or it is
    // met again and must not be listed twice.
    for (let i = refused.length - 1; i >= 0; i--) if (todo.includes(refused[i].edit)) refused.splice(i, 1);
  }
}

/** One edit, recorded as a version in its writer's name. */
function makeEdit(doc: YDoc, { by, fn }: Edit): unknown {
  const before = getMarkdown(doc);
  const count = versionCount(doc);
  const typed = unrecordedEdits(doc);
  const result = fn(doc);
  if (versionCount(doc) === 0 || getMarkdown(doc) !== before) {
    // Text typed a moment ago has no version yet: it is its writer's, not `by`'s.
    if (versionCount(doc) === count) recordEdits(doc, typed);
    checkpoint(doc, { ...versionCredit(by.actor), ...(by.label === undefined ? {} : { label: by.label }) });
  }
  return result;
}

/** Whether an edit changes which images the text names (doc-images.ts). */
function changesImages(before: string, after: string): boolean {
  if (before === after || (!before.includes("![") && !after.includes("!["))) return false;
  return refNames(before).sort().join("\n") !== refNames(after).sort().join("\n");
}

/** A saved state up to this size is broadcast whole; a larger one as what the save added. */
const BROADCAST_WHOLE = 64 * 1024;

/** After a save: tell live peers, and bring the row's copies of the text up to date. */
async function tellAndMirror(docId: string, saved: CrdtSaveResult, markdown: string): Promise<void> {
  // Awaited: this runs in a request handler on a serverless runtime, and a
  // function that returns while the broadcast is still in flight may be
  // frozen before it leaves. Never rejects — publish reports its own
  // failures — so the edit, already saved, is answered either way. A small
  // document goes out whole, so a peer that missed an earlier broadcast
  // catches up from this one. A large one would be over Realtime's limit on a
  // message, and a peer that missed something finds the gap and asks
  // (SyncSession).
  if (saved.changed) await broadcastCrdt(docId, saved.delta && saved.state.length > BROADCAST_WHOLE ? saved.delta : saved.state);
  // Keep the row's searchable copy and the property index in step (the CRDT
  // is the truth; these are derived from it).
  await mirrorDocContent(docId, markdown);
  await indexPropertiesQuietly(docId, markdown);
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
