// Sending a file into a vault, for every surface that does: the editor (paste,
// drop) and the sync daemon.
//
// A small file goes through the API in one request. A bigger one cannot: the
// hosted API refuses a request body over 4.5 MB before our code runs, and most
// screen recordings are bigger. So it goes straight to storage on a one-time
// signed URL, and the API then files it: it hashes what arrived, and writes
// the row. The caller sees one function either way.

import { limitRefusalIn, type LimitKind, type LimitRefusal } from "../limits";

/** Above this, a file goes straight to storage. Under 4.5 MB with room for the form around it. */
export const DIRECT_UPLOAD_BYTES = 4 * 1024 * 1024;

/**
 * The most one file may hold anywhere: the `vault-assets` bucket's own limit.
 * The hosted Markbase allows less (../limits.ts), which its API says.
 */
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
  /** The sha256 of the copy this one was made from: refused when the file at `path` is another by now. */
  base?: string;
}

export interface AssetUploadPorts {
  /** Reaches our API, with the caller's credentials. */
  api: (path: string, init: RequestInit) => Promise<Response>;
  /** Reaches storage. No credentials: the signed URL is the permission. */
  storage: (url: string, init: RequestInit) => Promise<Response>;
}

export type AssetUploadResult =
  /** `notice` is a sentence for a person whose storage is nearly full. */
  | { ok: true; asset: { path: string; url: string | null } | null; notice?: string }
  /** `reason` is a sentence for a person; `limit` is the free limit the file met, if that is why. */
  | { ok: false; reason: string; limit?: LimitKind };

const megabytes = (bytes: number): string => `${Math.ceil(bytes / (1024 * 1024))} MB`;

const OCTET_STREAM = "application/octet-stream";

const tooBig = (name: string, data: Blob): AssetUploadResult & { ok: false } => ({ ok: false, reason: `${name} is ${megabytes(data.size)}. The limit is ${megabytes(MAX_ASSET_BYTES)}.` });

/** PUT a file to the one-time URL the API answered with: the id it is then known by, or null when storage did not take it. */
async function sendToStorage(ports: AssetUploadPorts, started: Response, data: Blob): Promise<string | null> {
  const { upload_id, url } = (await started.json()) as { upload_id: string; url: string };
  const sent = await ports.storage(url, { method: "PUT", headers: { "content-type": data.type || OCTET_STREAM }, body: data });
  return sent.ok ? upload_id : null;
}

const failed = (name: string): AssetUploadResult & { ok: false } => ({ ok: false, reason: `Couldn't upload ${name}. Try again.` });

/** What the API said no with: a free limit in its own words, else that it failed. */
async function refused(res: Response, name: string): Promise<AssetUploadResult & { ok: false }> {
  const limit = limitRefusalIn((await res.json().catch(() => null)) as Partial<LimitRefusal> | null);
  return limit ? { ok: false, reason: limit.error, limit: limit.limit } : failed(name);
}

const postJson = (body: object): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

async function filed(res: Response, name: string): Promise<AssetUploadResult> {
  if (!res.ok) return refused(res, name);
  const { asset, notice } = (await res.json()) as { asset?: { path: string; url: string | null }; notice?: string };
  return { ok: true, asset: asset ?? null, ...(notice && { notice }) };
}

/** Upload one file into a vault. Throws only what the ports throw (no network). */
export async function uploadAssetFile(ports: AssetUploadPorts, file: AssetUpload): Promise<AssetUploadResult> {
  const { vaultId, name, data, path, docId, base } = file;
  if (data.size > MAX_ASSET_BYTES) return tooBig(name, data);

  if (data.size <= DIRECT_UPLOAD_BYTES) {
    const form = new FormData();
    form.set("file", data, name);
    form.set("vault_id", vaultId);
    if (path !== undefined) form.set("path", path);
    if (docId !== undefined) form.set("doc_id", docId);
    if (base !== undefined) form.set("base", base);
    return filed(await ports.api("/api/v1/assets", { method: "POST", body: form }), name);
  }

  const started = await ports.api("/api/v1/assets/uploads", postJson({ vault_id: vaultId, name, size: data.size }));
  if (!started.ok) return refused(started, name);
  const content_type = data.type || OCTET_STREAM;
  const upload_id = await sendToStorage(ports, started, data);
  if (upload_id === null) return failed(name);
  return filed(
    await ports.api("/api/v1/assets/uploads/finish", postJson({ vault_id: vaultId, upload_id, name, path, doc_id: docId, base, content_type })),
    name
  );
}

/** A Word document or a deck as its editor has it now (office-file.ts). */
export interface FileSave {
  docId: string;
  name: string;
  data: Blob;
  /** The sha256 of the copy it was made from. */
  base: string;
  /** What is in it now, for search and for agents. */
  text: string;
}

export type FileSaveResult =
  | { ok: true; sha256: string; notice?: string }
  /** Someone saved another copy in between. Theirs stays. */
  | { ok: false; newer: true }
  | { ok: false; newer?: false; reason: string };

/** Save a changed file over the one its document keeps. Throws only what the ports throw (no network). */
export async function saveDocFile(ports: AssetUploadPorts, { docId, name, data, base, text }: FileSave): Promise<FileSaveResult> {
  if (data.size > MAX_ASSET_BYTES) return tooBig(name, data);
  const form = new FormData();
  form.set("base", base);
  form.set("text", text);
  if (data.size + new Blob([text]).size <= DIRECT_UPLOAD_BYTES) {
    form.set("file", data, name);
  } else {
    const started = await ports.api(`/api/v1/docs/${docId}/file/uploads`, postJson({ size: data.size }));
    if (!started.ok) return refused(started, name);
    const upload_id = await sendToStorage(ports, started, data);
    if (upload_id === null) return failed(name);
    form.set("upload_id", upload_id);
  }
  const res = await ports.api(`/api/v1/docs/${docId}/file`, { method: "POST", body: form });
  if (res.status === 412) return { ok: false, newer: true };
  if (!res.ok) return refused(res, name);
  return { ok: true, ...((await res.json()) as { sha256: string; notice?: string }) };
}
