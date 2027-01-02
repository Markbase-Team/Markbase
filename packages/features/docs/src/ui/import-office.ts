import { api, ApiError } from "@markbase/shared/api-client";
import { fileDocument, uploadAssetFile } from "@markbase/shared/docs";
import { FREE_LIMITS, LIMIT_STATUS } from "@markbase/shared/limits";
import { officeKind, readOfficeFile, UnreadableFile } from "./read-office";
import { UPLOAD_PORTS } from "./use-vault-media";

// A file brought into a vault. It stays the file it is: it is listed under its
// own name and opens as its pages (@markbase/shared/docs/office-file).

export interface Imported {
  doc: { id: string; title: string };
  /** What did not come along, as sentences for the person. */
  left: string[];
  /** What the server says to an account that is nearly full. */
  notices: { documents?: string; storage?: string };
}

interface Created {
  doc: { id: string; title?: string };
  notice?: string;
}

const create = <T>(body: object): Promise<T> =>
  api.json<T>("/api/v1/docs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/** Import one file. Throws `UnreadableFile`, or the API's refusal to create the document. */
export async function importOfficeFile(vaultId: string, file: File): Promise<Imported> {
  const title = file.name;
  const read = await readOfficeFile(file);
  const kind = officeKind(title)!; // it was read as one
  const left: string[] = [];
  // Asked first: a file that is uploaded for a document there is no room for would stay in the vault.
  const check = () => create({ vault_id: vaultId, title, content: read.markdown, check: true });
  await check().catch((e) => {
    // A long file is shown whole. Only the text beside it is cut to what a document may hold.
    if (!(e instanceof ApiError) || e.status !== LIMIT_STATUS.document_size) throw e;
    read.markdown = read.markdown.slice(0, FREE_LIMITS.documentCharacters - 1_000);
    left.push(`${title} is long. You can read all of it, but search and agents have only its first ${FREE_LIMITS.documentCharacters.toLocaleString("en-US")} characters.`);
    return check();
  });

  const sent = await uploadAssetFile(UPLOAD_PORTS, { vaultId, name: title, data: file }).catch(() => null);
  if (!sent?.ok) throw new UnreadableFile(sent?.reason ?? `Couldn't upload ${title}. Check your connection.`);
  if (!sent.asset) throw new UnreadableFile(`Couldn't upload ${title}. Try again.`);
  if (read.scanned) left.push(`${title} is scanned. You can read it here, but search and agents find no text in it.`);

  const { doc, notice } = await create<Created>({ vault_id: vaultId, title, content: fileDocument(kind, sent.asset.path, read.markdown) });
  return { doc: { id: doc.id, title: doc.title ?? title }, left, notices: { documents: notice, storage: sent.notice } };
}
