import { accountOf, fileOf, setMarkdown, getMarkdown, withFileText, type FileKind } from "@markbase/shared/docs";
import { isJsonObject, type Json } from "@markbase/shared/json";
import { logFailure } from "@markbase/shared/failure";
import { FREE_LIMITS, LimitReached } from "@markbase/shared/limits";
import { assetsForDocument, editDocCrdt, getVault, listAssets, replaceAsset, roomForFile, isUploadId, shownTo, docAssetFor, docAssets, startAssetUpload, withinDocumentSize, type AssetRow } from "../server";
import { endpoint, type AllowedOnDoc } from "./define";
import { json } from "./respond";

// Saving a Word document or a deck that was changed in its editor: the file
// gets its new bytes, and the document beside it the text that is now in them
// (@markbase/shared/docs/office-file).
//
// Who may is who may edit the document, whoever's vault it is in. A file is
// saved whole, so two people cannot be merged as in a text: a save says which
// copy it was made from, and one made from an older copy is refused.

const TYPES: Partial<Record<FileKind, string>> = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};

const NOT_HERE = "The file of this document is not in its vault anymore.";

/** The file a document is, where this caller may change it. */
async function fileToSave({ doc, actor }: AllowedOnDoc): Promise<{ asset: AssetRow; type: string } | { error: Response }> {
  const file = fileOf(doc.content);
  const type = file && TYPES[file.kind];
  if (!file || !type || !doc.vault_id) return { error: json({ error: "This document has no file that can be changed here." }, 422) };
  const vault = await getVault(doc.vault_id);
  const files = vault ? assetsForDocument(vault, doc.owner_id, await listAssets(vault.id)) : [];
  // Its author's own file, which the author chose to show: an editor could write another's name in the front matter.
  const asset = docAssetFor(docAssets(doc.path, doc.content, files, shownTo(accountOf(actor), doc)), file.path.slice(1));
  if (!asset || asset.owner_id !== doc.owner_id) return { error: json({ error: NOT_HERE }, 404) };
  return { asset, type };
}

// POST { size } — a one-time URL for a file too big for one request, as
// docs_startAssetUpload gives, for whoever may edit the document.
export const startFileSaveEndpoint = endpoint({
  id: "docs_startFileSave",
  method: "POST",
  path: "/docs/:id/file/uploads",
  capability: "editor",
  scope: "write",
  params: [{ name: "size", type: "number", description: "The file's size in bytes. One that will not fit is refused here, before it is sent." }],
  summary: "Get a one-time URL to send a large Word or PowerPoint file to",
  humanOnly: true,
  why: "It answers with a URL to send a file's bytes to, which a tool call cannot do.",
}, async (req, _params, auth) => {
  const body = (await req.json().catch(() => null)) as Json;
  const size = isJsonObject(body) && typeof body.size === "number" ? body.size : 0;
  const found = await fileToSave(auth);
  if ("error" in found) return found.error;
  const { asset } = found;
  await roomForFile(req.headers, asset.vault_id, accountOf(auth.actor) ?? "", { name: auth.doc.title, bytes: size }, asset.size_bytes);
  const { uploadId, url } = await startAssetUpload(asset.vault_id);
  return json({ upload_id: uploadId, url }, 201);
});

// POST multipart/form-data: `file`, or the `upload_id` it was sent under; `base`,
// the sha256 of the copy it was made from; and `text`, what it now says.
export const saveFileEndpoint = endpoint({
  id: "docs_saveFile",
  method: "POST",
  path: "/docs/:id/file",
  capability: "editor",
  scope: "write",
  summary: "Save a changed Word or PowerPoint file",
  humanOnly: true,
  why: "It takes a multipart file upload, which a tool call's JSON arguments cannot carry.",
}, async (req, { id }, auth) => {
  const form = await req.formData().catch(() => null);
  if (!form) return json({ error: "Expected multipart/form-data" }, 400);
  const [file, uploadId, base, text] = ["file", "upload_id", "base", "text"].map((name) => form.get(name));
  if (typeof base !== "string" || typeof text !== "string") return json({ error: "base and text are required" }, 400);
  if (!(file instanceof File) && !isUploadId(uploadId)) return json({ error: "file or upload_id is required" }, 400);

  const found = await fileToSave(auth);
  if ("error" in found) return found.error;
  const { asset, type } = found;
  const { doc } = auth;
  let notice = null as string | null;
  const room = async (bytes: number) => {
    notice = await roomForFile(req.headers, asset.vault_id, accountOf(auth.actor) ?? "", { name: doc.title, bytes }, asset.size_bytes);
  };
  if (file instanceof File) await room(file.size);
  const saved = await replaceAsset(asset, base, file instanceof File ? { bytes: new Uint8Array(await file.arrayBuffer()) } : { uploadId: uploadId as string, room }, type);
  if (saved === null) return json({ error: "Nothing was uploaded under this upload_id" }, 404);
  if (saved === "newer") return json({ error: "This file was changed by someone else since you opened it." }, 412);

  // The file is what a person sees, and it is saved. Text that did not follow is put right by the next save.
  const write = (words: string) =>
    withinDocumentSize(
      req.headers,
      doc.owner_id,
      (y) => {
        const before = getMarkdown(y);
        const next = withFileText(before, words);
        if (next !== before) setMarkdown(y, next);
      },
      (change) => editDocCrdt(id, doc.content, { actor: auth.actor }, change)
    );
  await write(text)
    .catch((e) => {
      if (!(e instanceof LimitReached)) throw e;
      return write(text.slice(0, FREE_LIMITS.documentCharacters - 1_000));
    })
    .catch((e) => logFailure("docs_saveFile text", e as Error));
  return json({ sha256: saved.sha256, ...(notice && { notice }) });
});
