import { supabase } from "@markbase/server/supabase";
import { createHash, randomUUID } from "node:crypto";
import { ASSET_BUCKET, selectOrphans, type StoredObject } from "@markbase/shared/docs/media";

// Data layer for docs.assets (roadmap A6) — the index that lets a vault-relative
// image path be resolved to bytes.
//
// The markdown says `![d](assets/diagram.png)` and nothing else. This table maps
// (vault, path) → a content-addressed object, so the web can render the path and
// the daemon can write it to disk.
//
// Objects are keyed by the HASH of their bytes, never by the path: the same image
// pasted into five docs stores one object, an object is immutable (so it caches
// forever), and moving an asset is a row update rather than a copy. `path` is
// where a human filed it; `sha256` is what it is.

const db = () => supabase.schema("docs");

/** Signed-URL lifetime. Long enough to render a page, short enough that a leaked
 *  link stops working — the reason this bucket isn't public. */
export const ASSET_URL_TTL_SECONDS = 60 * 60;

export interface AssetRow {
  id: string;
  vault_id: string;
  path: string;
  sha256: string;
  size_bytes: number;
  content_type: string | null;
  owner_id: string;
  created_at: string;
  /** The vault its bytes are under, when its owner took it here from there. Null: this one. */
  stored_in: string | null;
}

/** Hex sha256 of the bytes — the content address, and the storage object key. */
export function hashBytes(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * Where the bytes live in the bucket. Namespaced by vault so one vault's objects
 * can never be enumerated from another, and content-addressed within it.
 */
export function objectKey(vaultId: string, sha256: string): string {
  return `${vaultId}/${sha256}`;
}

/** Where one asset's bytes are. */
export const objectOf = (a: Pick<AssetRow, "vault_id" | "sha256" | "stored_in">): string => objectKey(a.stored_in ?? a.vault_id, a.sha256);

/** The bytes under a vault that an asset still needs: the vault's own, and any its owner took to another. */
async function claimedUnder(vaultId: string, sha256?: string): Promise<Set<string>> {
  const claimed = new Set<string>();
  for (let from = 0; ; from += 1000) {
    let query = db().from("assets").select("sha256").or(`stored_in.eq.${vaultId},and(stored_in.is.null,vault_id.eq.${vaultId})`);
    if (sha256 !== undefined) query = query.eq("sha256", sha256);
    const { data, error } = await query.order("id").range(from, from + 999);
    if (error) throw error;
    for (const r of data as { sha256: string }[]) claimed.add(r.sha256);
    if (data.length < 1000) return claimed;
  }
}

/** Every asset in a vault — what the daemon diffs against the folder on disk. */
export async function listAssets(vaultId: string): Promise<AssetRow[]> {
  const { data, error } = await db()
    .from("assets")
    .select("*")
    .eq("vault_id", vaultId)
    .order("path", { ascending: true });
  if (error) throw error;
  return (data ?? []) as AssetRow[];
}

export async function getAssetByPath(vaultId: string, path: string): Promise<AssetRow | null> {
  const { data, error } = await db()
    .from("assets")
    .select("*")
    .eq("vault_id", vaultId)
    .eq("path", path)
    .maybeSingle();
  if (error) throw error;
  return (data as AssetRow | null) ?? null;
}

/**
 * Store bytes and index them at `path`.
 *
 * Upload first, row second: an object with no row is harmless garbage, while a row
 * with no object is a broken image in someone's document. If the bytes are already
 * there (same hash — the same image pasted twice) the upload is skipped, which is
 * the dedupe falling out of content-addressing rather than being implemented.
 */
export async function putAsset(input: {
  vaultId: string;
  ownerId: string;
  path: string;
  bytes: Uint8Array;
  contentType?: string;
}): Promise<AssetRow> {
  const sha256 = hashBytes(input.bytes);
  const key = objectKey(input.vaultId, sha256);

  const { error: upErr } = await supabase.storage
    .from(ASSET_BUCKET)
    .upload(key, input.bytes, {
      contentType: input.contentType ?? "application/octet-stream",
      // Immutable by construction: this key can only ever hold these bytes.
      upsert: false,
    });
  // A duplicate is success — the bytes we wanted are already there.
  if (upErr && !/exists/i.test(upErr.message)) throw upErr;

  return indexAsset(input, sha256);
}

/** The row that says which bytes a vault holds at a path. */
async function indexAsset(
  input: { vaultId: string; ownerId: string; path: string; bytes: Uint8Array; contentType?: string },
  sha256: string
): Promise<AssetRow> {
  const { data, error } = await db()
    .from("assets")
    .upsert(
      {
        vault_id: input.vaultId,
        path: input.path,
        sha256,
        size_bytes: input.bytes.byteLength,
        content_type: input.contentType ?? null,
        owner_id: input.ownerId,
        stored_in: null,
      },
      { onConflict: "vault_id,path" }
    )
    .select("*")
    .single();
  if (error) throw error;
  return data as AssetRow;
}

/**
 * Where a direct upload waits until it is filed. Flat beside the vault's other
 * objects, so one that is never finished is an unclaimed object like any other
 * and the orphan sweep removes it.
 */
const uploadKey = (vaultId: string, uploadId: string): string => `${vaultId}/upload-${uploadId}`;

/** A one-time URL to PUT a file to, for one too big to pass through the API. */
export async function startAssetUpload(vaultId: string): Promise<{ uploadId: string; url: string }> {
  const uploadId = randomUUID();
  const { data, error } = await supabase.storage
    .from(ASSET_BUCKET)
    .createSignedUploadUrl(uploadKey(vaultId, uploadId));
  if (error) throw error;
  return { uploadId, url: data.signedUrl };
}

/**
 * File a direct upload: move it to its content address and index it at `path`.
 * Null when nothing arrived under this id. The hash is worked out here from the
 * stored bytes, never taken from the caller: it is what the object is named by.
 * `room` is told how many bytes arrived; when it throws, they are dropped.
 */
export async function finishAssetUpload(input: {
  vaultId: string;
  ownerId: string;
  uploadId: string;
  path: string;
  contentType?: string;
  room?: (bytes: number) => Promise<void>;
}): Promise<AssetRow | null> {
  const bucket = supabase.storage.from(ASSET_BUCKET);
  const from = uploadKey(input.vaultId, input.uploadId);
  const { data: blob } = await bucket.download(from);
  if (!blob) return null;

  const bytes = new Uint8Array(await blob.arrayBuffer());
  try {
    await input.room?.(bytes.byteLength);
  } catch (e) {
    await bucket.remove([from]);
    throw e;
  }
  const sha256 = hashBytes(bytes);
  const { error } = await bucket.move(from, objectKey(input.vaultId, sha256));
  if (error) {
    // The vault already holds these bytes: drop the copy. Anything else is a failure.
    if (!/exists/i.test(error.message)) throw error;
    await bucket.remove([from]);
  }
  return indexAsset({ ...input, bytes }, sha256);
}

/** A time-limited URL the browser can render. */
export async function signAssetUrl(
  asset: Pick<AssetRow, "vault_id" | "sha256" | "stored_in">,
  ttlSeconds = ASSET_URL_TTL_SECONDS
): Promise<string | null> {
  const { data, error } = await supabase.storage
    .from(ASSET_BUCKET)
    .createSignedUrl(objectOf(asset), ttlSeconds);
  if (error) return null;
  return data?.signedUrl ?? null;
}

/** Raw bytes — the daemon writing an asset to disk. */
export async function downloadAsset(vaultId: string, sha256: string): Promise<Uint8Array | null> {
  const { data, error } = await supabase.storage
    .from(ASSET_BUCKET)
    .download(objectKey(vaultId, sha256));
  if (error || !data) return null;
  return new Uint8Array(await data.arrayBuffer());
}

/**
 * Forget an asset at a path. The object survives if any other path still points at
 * the same bytes — deleting it would blank the image everywhere else it's used,
 * which is exactly the trap content-addressing sets for a careless delete.
 *
 * KNOWN GAP: this is the only path that cleans up an object, and a CASCADE goes
 * around it. Deleting a vault drops its `assets` rows in Postgres, which never
 * tells Storage, so the objects leak. An FK can't help — there's no foreign key
 * from Postgres to a blob store, and Storage refuses direct SQL deletes by design.
 * Every system with an external blob store has this and answers it the same way:
 * a periodic sweep for objects whose row is gone. See `orphanAssetObjects`.
 */
export async function deleteAsset(vaultId: string, path: string): Promise<void> {
  const asset = await getAssetByPath(vaultId, path);
  if (!asset) return;

  const { error } = await db().from("assets").delete().eq("id", asset.id);
  if (error) throw error;

  if (!(await claimedUnder(asset.stored_in ?? asset.vault_id, asset.sha256)).has(asset.sha256)) {
    await supabase.storage.from(ASSET_BUCKET).remove([objectOf(asset)]);
  }
}

/**
 * Object keys in a vault's storage prefix that no `assets` row claims — the leak a
 * cascade leaves behind (see deleteAsset). Returns them rather than deleting, so a
 * caller can log, count, or sweep deliberately: deleting user bytes on the say-so
 * of a query that might have raced an insert is not something to do implicitly.
 */
export async function orphanAssetObjects(
  vaultId: string,
  graceMs = ORPHAN_GRACE_MS,
  now = Date.now()
): Promise<string[]> {
  const { data, error } = await supabase.storage.from(ASSET_BUCKET).list(vaultId, { limit: 1000 });
  if (error || !data) return [];
  const claimed = await claimedUnder(vaultId);
  return selectOrphans(data as StoredObject[], claimed, now, graceMs).map(
    (name) => `${vaultId}/${name}`
  );
}

/**
 * How long an object must sit unclaimed before we believe it's abandoned.
 *
 * putAsset uploads bytes and THEN writes the row, so an object legitimately has no
 * row for a moment. Sweeping inside that window would delete the image someone
 * just pasted. A day is far longer than that gap and costs nothing but a little
 * storage.
 */
export const ORPHAN_GRACE_MS = 24 * 60 * 60 * 1000;

/**
 * Sweep every vault's abandoned objects.
 *
 * This has to walk the BUCKET rather than the vaults table, because the worst leak
 * is a DELETED vault: its rows are gone, so there is nothing left in Postgres to
 * enumerate — only a prefix full of bytes nobody will ever ask for again. Each
 * top-level prefix is a vault id, whether or not that vault still exists.
 *
 * Defaults to a DRY RUN. Deleting user bytes is unrecoverable, so the caller says
 * `commit: true` explicitly, and can look first.
 */
export async function sweepOrphanAssets(
  opts: { commit?: boolean; graceMs?: number; now?: number } = {}
): Promise<{ orphans: string[]; removed: number }> {
  const graceMs = opts.graceMs ?? ORPHAN_GRACE_MS;
  const now = opts.now ?? Date.now();

  const { data: prefixes, error } = await supabase.storage
    .from(ASSET_BUCKET)
    .list("", { limit: 1000 });
  if (error || !prefixes) return { orphans: [], removed: 0 };

  const orphans: string[] = [];
  for (const p of prefixes) {
    // A prefix is a vault id. If the vault is gone, nothing claims what is under it,
    // but for images a teammate took along, and the rest are orphans — which is exactly the case we're here for.
    orphans.push(...(await orphanAssetObjects(p.name, graceMs, now)));
  }

  if (!opts.commit || orphans.length === 0) return { orphans, removed: 0 };
  const { error: rmErr } = await supabase.storage.from(ASSET_BUCKET).remove(orphans);
  if (rmErr) throw rmErr;
  return { orphans, removed: orphans.length };
}
