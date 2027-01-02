import { createHash } from "node:crypto";
import { normalizePath } from "@markbase/shared/folders";
import { accountOf, assetPathFor, getMarkdown, KNOWLEDGE } from "@markbase/shared/docs";
import { isJsonObject, type Json } from "@markbase/shared/json";
import {
  docAssetFor,
  docAssets,
  listAssets,
  publishedTabText,
  readDocCrdt,
  type DocAsset,
  finishAssetUpload,
  putAsset,
  shownTo,
  signAssetUrl,
  startAssetUpload,
  assetsForDocument,
  docAssetsForTeam,
  assetsForPerson,
  getVault,
  isInVault,
  isUploadId,
  mayPlace,
  roomForFile,
  roleInVault,
  type AssetRow,
} from "../server";
import { accountActor, requireDocCapability } from "./actor";
import { endpoint, selfCheckedEndpoint } from "./define";
import { EDITORS_SHARE } from "./documents";
import { json, empty } from "./respond";

// Media in a vault (roadmap A6).
//
// The markdown only ever says `![d](assets/diagram.png)`. These endpoints are
// how a surface turns that path into bytes: GET lists a vault's assets with
// signed URLs to render, POST stores an upload and answers with the path to
// write into the markdown.

/** What an upload over another person's file of the same name in a team's vault is told. */
const TAKEN = "Someone else's file has this name in the vault. Rename yours.";

type AssetSummary = Record<string, string | number | null>;

const summary = (a: AssetRow, url: string | null): AssetSummary => ({
  path: a.path,
  sha256: a.sha256,
  size_bytes: a.size_bytes,
  content_type: a.content_type,
  url,
});

async function withUrl(a: AssetRow): Promise<AssetSummary> {
  // Time-limited: the bucket is private precisely so a leaked link expires.
  return summary(a, await signAssetUrl(a));
}

/**
 * A tag for this answer: changes when any asset is added, removed, moved or
 * replaced, and differs between the with-URLs and without-URLs forms. The sync
 * daemon asks every 15 s and nearly always gets "no change" — answered with a
 * 304 and no signing, which on 2026-09-13 was ~60% of the database's traffic.
 */
function listTag(assets: DocAsset[], withUrls: boolean): string {
  const h = createHash("sha256").update(withUrls ? "urls\n" : "bare\n");
  for (const { row: a, targets } of assets) h.update(`${a.path}\0${a.sha256}\0${targets.join("\0")}\n`);
  return `"${h.digest("base64url")}"`;
}

/** The files of a vault that a document of this author's can show. */
async function filesFor(vaultId: string, authorId: string): Promise<AssetRow[]> {
  const [vault, assets] = await Promise.all([getVault(vaultId), listAssets(vaultId)]);
  return vault ? assetsForDocument(vault, authorId, assets) : [];
}

/**
 * What one reader may see of a document's files, or the refusal to return.
 *
 * Anyone who may read the document sees the files its text shows, out of its
 * vault: a member or a guest gets exactly what the document asks for, never the
 * rest of the owner's vault, and of what it asks for, what its owner put there
 * (doc-images.ts). The text is the live one (the CRDT), not the row's
 * `content` mirror, which the editor does not keep in step, so an image typed a
 * moment ago is there. A reader who may not read the document still sees the
 * files a published page shows, from the text that page shows.
 */
async function docReader(
  req: Request,
  docId: string
): Promise<{ assets: DocAsset[]; isPublic: boolean } | { error: Response }> {
  const auth = await requireDocCapability(req, docId, "viewer");
  if (auth.ok) {
    const { doc } = auth;
    if (!doc.vault_id) return { assets: [], isPublic: false };
    const [markdown, files] = await Promise.all([
      readDocCrdt(doc.id, doc.content, getMarkdown),
      filesFor(doc.vault_id, doc.owner_id),
    ]);
    const shown = shownTo(accountOf(auth.actor), doc);
    return { assets: auth.team ? docAssetsForTeam(doc.path, markdown, files, shown) : docAssets(doc.path, markdown, files, shown), isPublic: false };
  }
  const published = await publishedTabText(docId);
  if (!published) return { error: json({ error: auth.error }, auth.status) };
  return {
    assets: published.vaultId ? docAssets(published.path, published.markdown, await filesFor(published.vaultId, published.ownerId), published.shown) : [],
    isPublic: true,
  };
}

// GET ?vault=<id> — every asset in the vault, each with a signed URL, for its
// owner. In a team's vault, the ones the caller can see. With `path=`, that one alone. `urls=0` leaves the URLs out (url: null) for callers that only diff
// the list. Honors If-None-Match: an unchanged list is a 304.
//
// GET ?doc=<id> — the one route to a document's images (`docAssetsPath`), for
// every reader: the files the document shows, each with the targets in its text
// that name it. Same shape, same tag, same 304. Add `path=<target>` and it
// redirects to that one file instead, for an <img> that cannot call an API.
// Images and other files a vault's documents link to.
export const listAssetsEndpoint = selfCheckedEndpoint({
  id: "docs_listAssets",
  method: "GET",
  path: "/assets",
  capability: null,
  scope: "read",
  params: [
    { name: "vault", type: "string", description: "One of your vaults: every file in it. Exclusive with doc." },
    { name: "doc", type: "string", description: "A document you can read: the files it links to. Exclusive with vault." },
    { name: "path", type: "string", description: "With doc: one image as the document writes it. Answers with a redirect to the file. With vault: list only the file at this path." },
    { name: "urls", type: "string", description: "`0`: leave out the signed download URLs." },
  ],
  summary: "List the images and files in a vault, or the ones a document links to",
}, "Asked about a document, anyone who may read that document may list its images, a member it was shared with or a guest on its share link included, and anyone at all may fetch the images a published page shows; asked about a vault, only whoever is in it. Which rule applies depends on the query, so the handler decides.", async (req) => {
  const params = new URL(req.url).searchParams;
  const vaultId = params.get("vault");
  const docId = params.get("doc");
  const target = params.get("path");
  if (vaultId && docId) return json({ error: "vault and doc are exclusive" }, 400);
  if (!vaultId && !docId) return json({ error: "vault or doc is required" }, 400);

  let assets: DocAsset[];
  if (docId) {
    const reader = await docReader(req, docId);
    if ("error" in reader) return reader.error;
    if (target !== null) {
      const row = docAssetFor(reader.assets, target);
      const url = row ? await signAssetUrl(row) : null;
      if (!url) return json({ error: "No such image in this document" }, 404);
      return empty(302, {
        Location: url,
        // Well inside the signed URL's hour, so a cached redirect never points
        // at an expired link. Shared caches only for a published page's image.
        "Cache-Control": reader.isPublic ? "public, max-age=0, s-maxage=300" : "private, max-age=300",
      });
    }
    assets = reader.assets;
  } else {
    const a = await accountActor(req);
    if ("error" in a) return a.error;
    const vault = await getVault(vaultId as string);
    if (!vault || !(await roleInVault(vault, a.actor.userId))) {
      return json({ error: "Vault not found" }, 404);
    }
    assets = (await assetsForPerson(vault, a.actor.userId)).filter((row) => target === null || row.path === target).map((row) => ({ row, targets: [] }));
  }

  const withUrls = params.get("urls") !== "0";
  const etag = listTag(assets, withUrls);
  const headers = { ETag: etag, "Cache-Control": "private, no-cache" };
  if (req.headers.get("if-none-match") === etag) {
    return empty(304, headers);
  }
  const body = await Promise.all(
    assets.map(async ({ row, targets }) => ({ ...summary(row, withUrls ? await signAssetUrl(row) : null), targets }))
  );
  return json({ assets: body }, 200, headers);
});

/**
 * Where an upload is filed. A caller-supplied path is honoured (the daemon
 * uploading a file the user already filed); otherwise we pick a free name under
 * assets/, which is the convention Obsidian and most markdown tooling expect.
 * Put in a document the caller has from their team, it goes under Knowledge
 * like the document, or only the caller could see it. Null when the name is
 * someone else's file, or the file there is not `base` anymore, the copy the
 * upload was made from. `replaces` is the size of the caller's own file there.
 */
async function pathFor(req: Request, vaultId: string, userId: string, wanted: unknown, docId: unknown, name: string, base: unknown): Promise<{ path: string; replaces: number } | null> {
  const files = await listAssets(vaultId);
  if (typeof wanted === "string" && wanted.trim()) {
    const path = normalizePath(wanted);
    const there = files.find((x) => x.path === path);
    if (there && typeof base === "string" && base && there.sha256 !== base) return null;
    return there && there.owner_id !== userId ? null : { path, replaces: there?.size_bytes ?? 0 };
  }
  const taken = files.map((x) => x.path);
  const on = typeof docId === "string" && docId ? await requireDocCapability(req, docId, "editor") : null;
  if (!on?.ok || !on.team || on.doc.vault_id !== vaultId) return { path: assetPathFor(name, taken), replaces: 0 };
  const folder = `${KNOWLEDGE}/`;
  return { path: folder + assetPathFor(name, taken.filter((p) => p.startsWith(folder)).map((p) => p.slice(folder.length))), replaces: 0 };
}

// POST — store an upload. multipart/form-data: file, vault_id, and an
// optional path (omit it and we file the image under assets/ for you).
export const uploadAssetEndpoint = endpoint({
  id: "docs_uploadAsset",
  method: "POST",
  path: "/assets",
  capability: null,
  scope: "write",
  summary: "Upload an image or file into a vault",
  humanOnly: true,
  why: "It takes a multipart file upload, which a tool call's JSON arguments cannot carry.",
}, async (req, _params, a) => {
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return json({ error: "Expected multipart/form-data" }, 400);
  }

  const file = form.get("file");
  const vaultId = form.get("vault_id");
  if (!(file instanceof File)) return json({ error: "file is required" }, 400);
  if (typeof vaultId !== "string" || !vaultId) {
    return json({ error: "vault_id is required" }, 400);
  }
  if (!(await isInVault(vaultId, a.actor.userId))) {
    return json({ error: "Vault not found" }, 404);
  }

  const place = await pathFor(req, vaultId, a.actor.userId, form.get("path"), form.get("doc_id"), file.name, form.get("base"));
  if (place === null) return json({ error: TAKEN }, 409);
  if (!(await mayPlace(vaultId, place.path, a.actor.userId))) return json({ error: EDITORS_SHARE }, 403);
  const notice = await roomForFile(req.headers, vaultId, a.actor.userId, { name: file.name, bytes: file.size }, place.replaces);

  const bytes = new Uint8Array(await file.arrayBuffer());
  const asset = await putAsset({
    vaultId,
    ownerId: a.actor.userId,
    path: place.path,
    bytes,
    contentType: file.type || undefined,
  });

  // `path` is what the caller writes into the markdown — never the URL.
  return json({ asset: await withUrl(asset), ...(notice && { notice }) }, 201);
});

// A file too big for one request to the API (the host refuses a body over
// 4.5 MB) takes three steps, all of them `uploadAssetFile`'s (@markbase/shared/docs):
// ask for a URL here, PUT the bytes to storage, then have them filed.

/** The request's JSON body, or null when it is not one. */
async function bodyOf(req: Request): Promise<Record<string, unknown> | null> {
  const body = (await req.json().catch(() => null)) as Json;
  return isJsonObject(body) ? body : null;
}

// POST { vault_id, name?, size? } — a one-time URL to PUT the file to. With the
// file's size, one that will not fit is refused before its bytes are sent.
export const startAssetUploadEndpoint = endpoint({
  id: "docs_startAssetUpload",
  method: "POST",
  path: "/assets/uploads",
  capability: null,
  connectionAccess: "editor",
  scope: "write",
  params: [
    { name: "vault_id", type: "string", required: true },
    { name: "name", type: "string", description: "The file's own name." },
    { name: "size", type: "number", description: "Its size in bytes. One that will not fit is refused here, before it is sent." },
  ],
  summary: "Get a one-time URL to upload a large file to",
  humanOnly: true,
  why: "It answers with a URL to send a file's bytes to, which a tool call cannot do.",
}, async (req, _params, a) => {
  const { vault_id: vaultId, name, size } = (await bodyOf(req)) ?? {};
  if (typeof vaultId !== "string" || !vaultId) return json({ error: "vault_id is required" }, 400);
  if (!(await isInVault(vaultId, a.actor.userId))) return json({ error: "Vault not found" }, 404);
  await roomForFile(req.headers, vaultId, a.actor.userId, { name: typeof name === "string" && name ? name : "This file", bytes: typeof size === "number" ? size : 0 });
  const { uploadId, url } = await startAssetUpload(vaultId);
  return json({ upload_id: uploadId, url }, 201);
});

// POST { vault_id, upload_id, name, path?, content_type? } — file what was sent.
export const finishAssetUploadEndpoint = endpoint({
  id: "docs_finishAssetUpload",
  method: "POST",
  path: "/assets/uploads/finish",
  capability: null,
  connectionAccess: "editor",
  scope: "write",
  params: [
    { name: "vault_id", type: "string", required: true },
    { name: "upload_id", type: "string", required: true, description: "From docs_startAssetUpload." },
    { name: "name", type: "string", required: true, description: "The file's own name." },
    { name: "path", type: "string", description: "Where to file it in the vault. Left out, a free name under assets/." },
    { name: "doc_id", type: "string", description: "The document it is being put in." },
    { name: "base", type: "string", description: "The sha256 of the copy this one was made from. Refused when the file at `path` is another by now." },
    { name: "content_type", type: "string" },
  ],
  summary: "File a large upload in its vault once its bytes are sent",
  humanOnly: true,
  why: "It is the last step of a file upload, which a tool call cannot make.",
}, async (req, _params, a) => {
  const body = (await bodyOf(req)) ?? {};
  const { vault_id: vaultId, upload_id: uploadId, name, content_type: contentType } = body;
  if (typeof vaultId !== "string" || !vaultId) return json({ error: "vault_id is required" }, 400);
  if (!isUploadId(uploadId)) return json({ error: "upload_id is required" }, 400);
  if (typeof name !== "string" || !name) return json({ error: "name is required" }, 400);
  if (!(await isInVault(vaultId, a.actor.userId))) return json({ error: "Vault not found" }, 404);

  const place = await pathFor(req, vaultId, a.actor.userId, body.path, body.doc_id, name, body.base);
  if (place === null) return json({ error: TAKEN }, 409);
  if (!(await mayPlace(vaultId, place.path, a.actor.userId))) return json({ error: EDITORS_SHARE }, 403);
  let notice = null as string | null;
  const asset = await finishAssetUpload({
    vaultId,
    ownerId: a.actor.userId,
    uploadId,
    path: place.path,
    contentType: typeof contentType === "string" ? contentType : undefined,
    // Of what arrived, not of what was said to be coming.
    room: async (bytes) => {
      notice = await roomForFile(req.headers, vaultId, a.actor.userId, { name, bytes }, place.replaces);
    },
  });
  if (!asset) return json({ error: "Nothing was uploaded under this upload_id" }, 404);
  return json({ asset: await withUrl(asset), ...(notice && { notice }) }, 201);
});
