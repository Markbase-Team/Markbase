import * as Y from "yjs";
import { supabase } from "@markbase/server/supabase";
import { imagesHeld, keepImages, NOBODY, type Saver } from "./doc-images";
import { archiveBeforeSave } from "./version-archive";
import {
  SupabaseDocPubSub,
  base64ToBytes,
  bytesToBase64,
  bytesEqual,
  mergeSnapshot,
  retryingDb,
  type AgentActivity,
  type DbResult,
} from "@markbase/shared/docs";

// The server's side of docs.doc_crdt (security lockdown stage 2).
//
// This is the ONLY code that reads or writes the table. It runs with the secret
// key, which bypasses the grants and policies; the question of who may call it
// is answered before it is reached, by requireDocCapability in the handler.
//
// A save MERGES: the incoming state is combined with the stored one and the
// result written with a compare-and-swap on `version`, so two clients saving at
// once both land, and a client whose replica is behind cannot erase what it has
// not yet received. The old upsert could, and that mattered more once the
// daemons started polling for changes instead of hearing every delta live.

const TABLE = "doc_crdt";
const db = () => supabase.schema("docs").from(TABLE);

/** How many lost races a save tolerates before it reports one. */
export const SAVE_ATTEMPTS = 12;

/** Wait a little, and not as long as the others that lost the same race, before trying again. */
export function afterLostRace(attempt: number): Promise<void> {
  return new Promise((r) => setTimeout(r, Math.random() * Math.min(20 * 2 ** attempt, 500)));
}

interface Row {
  state: string;
  version: number;
}

export interface CrdtSnapshot {
  state: Uint8Array;
  version: number;
}

/** The stored snapshot, or null when the document has none yet. */
export async function loadCrdtSnapshot(docId: string): Promise<CrdtSnapshot | null> {
  const row = await retryingDb(
    `loading the snapshot for ${docId}`,
    () => db().select("state, version").eq("doc_id", docId).maybeSingle<Row>()
  );
  if (!row || !row.state) return null;
  return { state: base64ToBytes(row.state), version: Number(row.version) };
}

export interface CrdtSaveResult {
  version: number;
  /** False when the stored state already held everything `incoming` had. */
  changed: boolean;
  /** What `incoming` added — the broadcast for live peers. Null when nothing. */
  delta: Uint8Array | null;
  /** The merged state now stored. */
  state: Uint8Array;
}

/** A marker a write returns in place of data when its compare-and-swap lost. */
const LOST = Symbol("lost the race");

/**
 * Merge `incoming` into the stored snapshot and persist the result.
 *
 * Throws on bytes that are not a Yjs update (from mergeSnapshot), and on a
 * cloud failure that outlasts the retry policy.
 *
 * `by` is whose save it is, which decides whether the images it adds are shown
 * to anyone but the document's owner (doc-images.ts). Left out, they are not.
 *
 * With `onto`, what `incoming` was made from (null: no snapshot yet), it is
 * saved only onto that: null back means someone else saved first, nothing was
 * written, and the caller makes its change again on the newer text. Without it
 * a lost race is merged and tried again here.
 */
export async function saveCrdtSnapshot(docId: string, incoming: Uint8Array, by?: Saver): Promise<CrdtSaveResult>;
export async function saveCrdtSnapshot(docId: string, incoming: Uint8Array, by: Saver, onto: CrdtSnapshot | null): Promise<CrdtSaveResult | null>;
export async function saveCrdtSnapshot(docId: string, incoming: Uint8Array, by: Saver = NOBODY, onto?: CrdtSnapshot | null): Promise<CrdtSaveResult | null> {
  if (onto !== undefined) return saveOnto(docId, incoming, by, onto, await imagesHeld(docId));
  for (let attempt = 0; attempt < SAVE_ATTEMPTS; attempt++) {
    if (attempt > 0) await afterLostRace(attempt);
    const [existing, held] = await Promise.all([loadCrdtSnapshot(docId), imagesHeld(docId)]);
    const saved = await saveOnto(docId, incoming, by, existing, held);
    if (saved) return saved;
  }
  throw new Error(`saving the snapshot for ${docId}: lost the race ${SAVE_ATTEMPTS} times`);
}

/** One try at a save: null when the stored snapshot is no longer `existing`. */
async function saveOnto(
  docId: string,
  incoming: Uint8Array,
  by: Saver,
  existing: CrdtSnapshot | null,
  held: Awaited<ReturnType<typeof imagesHeld>>
): Promise<CrdtSaveResult | null> {
  const merged = mergeSnapshot(existing?.state ?? null, incoming);
  if (existing && !merged.changed) {
    // Someone who heard this edit live may have saved it first.
    if (by.images?.length) await keepImages(docId, held, by, existing.state, existing.state);
    return { version: existing.version, changed: false, delta: null, state: existing.state };
  }
  // The oldest versions go to the archive on the way in (version-archive.ts).
  // The delta is worked out again, so live peers drop them too.
  const archived = await archiveBeforeSave(docId, merged.state);
  // Re-encoded, what the merge added may turn out to be nothing.
  if (existing && archived && bytesEqual(archived, existing.state)) {
    return { version: existing.version, changed: false, delta: null, state: existing.state };
  }
  const state = archived ?? merged.state;
  await keepImages(docId, held, by, existing?.state ?? null, state);
  const delta = archived && existing ? Y.diffUpdate(archived, Y.encodeStateVectorFromUpdate(existing.state)) : (archived ?? merged.delta);
  const version = (existing?.version ?? 0) + 1;
  const row = {
    state: bytesToBase64(state),
    version,
    updated_at: new Date().toISOString(),
  };
  const outcome = existing
    ? await retryingDb<typeof LOST | null>(`saving the snapshot for ${docId}`, async () => {
        // Zero rows updated means someone else got there first.
        const res = await db()
          .update(row)
          .eq("doc_id", docId)
          .eq("version", existing.version)
          .select("version");
        return { ...res, data: res.error ? null : res.data.length === 0 ? LOST : null };
      })
    : await retryingDb<typeof LOST | null>(`seeding the snapshot for ${docId}`, async () => {
        const res = await db().insert({ doc_id: docId, ...row });
        // 23505: a row appeared since we looked. Not an error — a race.
        if (res.error?.code === "23505") return { data: LOST, error: null, status: res.status };
        return { data: null, error: res.error, status: res.status } as DbResult<typeof LOST | null>;
      });
  return outcome === LOST ? null : { version, changed: true, delta, state };
}

/** One channel set per process; channels are keyed by document inside it. */
let pubsub: SupabaseDocPubSub | null = null;

/**
 * Tell live peers about an update. The server publishes with the secret key
 * over the broadcast endpoint; it joins nothing. Never rejects — publish
 * reports its own failures — and a missed broadcast is reconciled by the next
 * snapshot load.
 */
export function broadcastCrdt(docId: string, update: Uint8Array): Promise<void> {
  return channels().publish(docId, update);
}

/** Tell whoever has the document open what an agent is doing in it. Never rejects, and nothing is stored. */
export function broadcastActivity(docId: string, activity: AgentActivity): Promise<void> {
  return channels().tellActivity(docId, activity);
}

function channels(): SupabaseDocPubSub {
  return (pubsub ??= new SupabaseDocPubSub(supabase));
}

export interface CrdtChange {
  doc_id: string;
  version: number;
}

export interface CrdtChanges {
  /** Hand this back as `since` next time. */
  cursor: string;
  changes: CrdtChange[];
}

/**
 * The poll window reaches back this far behind the cursor. A row's
 * `updated_at` is stamped before its write commits, so a poll that ran in
 * between would otherwise step past it. Pollers dedupe by version, so a row
 * reported twice costs nothing.
 */
const CHANGES_OVERLAP_MS = 2_000;

/**
 * Which documents the feed covers — the two folders a daemon can hold.
 * `{ vaultId }` is one of the user's own vaults (a document shared with them
 * lives in its owner's vault, so it is not there); `"shared"` is their Shared
 * Vault: documents they are a member of but do not own. Nothing: both, which is
 * what the desktop window shows.
 */
export type CrdtChangesScope = { vaultId?: string } | "shared";

/**
 * Snapshots newer than `since` among the documents `userId` can see, within
 * `scope`.
 *
 * No `since` establishes the cursor and reports nothing: the caller has not
 * loaded anything yet, so there is nothing it could be behind on.
 */
export async function listCrdtChanges(
  userId: string,
  since: string | null,
  scope: CrdtChangesScope = {}
): Promise<CrdtChanges> {
  if (!since) return { cursor: new Date().toISOString(), changes: [] };
  const from = new Date(since);
  if (Number.isNaN(from.getTime())) throw new Error("since must be an ISO timestamp");
  const rows = await retryingDb(
    "listing changed snapshots",
    () =>
      supabase.schema("docs").rpc("crdt_changes", {
        p_user: userId,
        p_since: new Date(from.getTime() - CHANGES_OVERLAP_MS).toISOString(),
        p_vault: scope === "shared" ? null : (scope.vaultId ?? null),
        p_shared: scope === "shared",
      }) as unknown as PromiseLike<
        DbResult<Array<{ doc_id: string; version: number; updated_at: string }>>
      >
  );
  const list = rows ?? [];
  const cursor = list.length ? list[list.length - 1].updated_at : since;
  return {
    cursor,
    changes: list.map((r) => ({ doc_id: r.doc_id, version: Number(r.version) })),
  };
}
