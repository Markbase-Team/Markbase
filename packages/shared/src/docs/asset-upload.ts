// Sending a file into a vault, for every surface that does: the editor (paste,
// drop) and the sync daemon.
//
// A small file goes through the API in one request. A bigger one cannot: the
// hosted API refuses a request body over 4.5 MB before our code runs, and most
// screen recordings are bigger. So it goes straight to storage on a one-time
// signed URL, and the API then files it: it hashes what arrived, and writes
// the row. The caller sees one function either way.

/** Above this, a file goes straight to storage. Under 4.5 MB with room for the form around it. */
export const DIRECT_UPLOAD_BYTES = 4 * 1024 * 1024;

/** The most one file may hold: the `vault-assets` bucket's own limit. */
export const MAX_ASSET_BYTES = 25 * 1024 * 1024;

export interface AssetUpload {
  vaultId: string;
  /** The file's own name; the server picks a free `assets/` path from it. */
  name: string;
  data: Blob;
  /** Where the file already lives in the vault, when it does. */
  path?: string;
  /** The document it is being put in. In a team's vault, that is what says whether the team can see it. */
  docId?: string;
}

export interface AssetUploadPorts {
  /** Reaches our API, with the caller's credentials. */
  api: (path: string, init: RequestInit) => Promise<Response>;
  /** Reaches storage. No credentials: the signed URL is the permission. */
  storage: (url: string, init: RequestInit) => Promise<Response>;
}

export type AssetUploadResult =
  | { ok: true; asset: { path: string; url: string | null } | null }
  /** `reason` is a sentence for a person. */
  | { ok: false; reason: string };

const megabytes = (bytes: number): string => `${Math.ceil(bytes / (1024 * 1024))} MB`;

const refused = (name: string): AssetUploadResult => ({ ok: false, reason: `Couldn't upload ${name}. Try again.` });

const postJson = (body: object): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

async function filed(res: Response, name: string): Promise<AssetUploadResult> {
  if (!res.ok) return refused(name);
  const { asset } = (await res.json()) as { asset?: { path: string; url: string | null } };
  return { ok: true, asset: asset ?? null };
}

/** Upload one file into a vault. Throws only what the ports throw (no network). */
export async function uploadAssetFile(ports: AssetUploadPorts, file: AssetUpload): Promise<AssetUploadResult> {
  const { vaultId, name, data, path, docId } = file;
  if (data.size > MAX_ASSET_BYTES) {
    return { ok: false, reason: `${name} is ${megabytes(data.size)}. The limit is ${megabytes(MAX_ASSET_BYTES)}.` };
  }

  if (data.size <= DIRECT_UPLOAD_BYTES) {
    const form = new FormData();
    form.set("file", data, name);
    form.set("vault_id", vaultId);
    if (path !== undefined) form.set("path", path);
    if (docId !== undefined) form.set("doc_id", docId);
    return filed(await ports.api("/api/v1/assets", { method: "POST", body: form }), name);
  }

  const started = await ports.api("/api/v1/assets/uploads", postJson({ vault_id: vaultId }));
  if (!started.ok) return refused(name);
  const { upload_id, url } = (await started.json()) as { upload_id: string; url: string };
  const content_type = data.type || "application/octet-stream";
  const sent = await ports.storage(url, { method: "PUT", headers: { "content-type": content_type }, body: data });
  if (!sent.ok) return refused(name);
  return filed(
    await ports.api("/api/v1/assets/uploads/finish", postJson({ vault_id: vaultId, upload_id, name, path, doc_id: docId, content_type })),
    name
  );
}
