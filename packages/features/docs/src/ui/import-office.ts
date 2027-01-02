import { api, ApiError } from "@markbase/shared/api-client";
import { pdfDocument, uploadAssetFile } from "@markbase/shared/docs";
import { FREE_LIMITS, LIMIT_STATUS } from "@markbase/shared/limits";
import { importedText, officeKind, readOfficeFile, stemOf, UnreadableFile } from "./read-office";
import { UPLOAD_PORTS } from "./use-vault-media";

// A file brought into a vault. A PDF stays a PDF: it is listed as one and opens
// as its pages (@markbase/shared/docs/pdf-file). A Word or PowerPoint file, which
// no page here can show, becomes a document with its text and pictures, and the
// file itself is kept beside it.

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

const extension = (name: string): string => /\.[^.]+$/.exec(name)?.[0] ?? "";

const create = <T>(body: object): Promise<T> =>
  api.json<T>("/api/v1/docs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/** Import one file. Throws `UnreadableFile`, or the API's refusal to create the document. */
export async function importOfficeFile(vaultId: string, file: File): Promise<Imported> {
  const pdf = officeKind(file.name) === "pdf";
  const title = pdf ? file.name : stemOf(file.name);
  const read = await readOfficeFile(file);
  const left: string[] = [];
  // Asked first: a file that is uploaded for a document there is no room for would stay in the vault.
  const check = () => create({ vault_id: vaultId, title, content: read.markdown, check: true });
  await check().catch((e) => {
    // A long PDF is shown whole. Only the text beside it is cut to what a document may hold.
    if (!pdf || !(e instanceof ApiError) || e.status !== LIMIT_STATUS.document_size) throw e;
    read.markdown = read.markdown.slice(0, FREE_LIMITS.documentCharacters - 1_000);
    left.push(`${file.name} is long. You can read all of it, but search and agents have only its first ${FREE_LIMITS.documentCharacters.toLocaleString("en-US")} characters.`);
    return check();
  });

  const notices: Imported["notices"] = {};
  const upload = async (name: string, data: Blob): Promise<{ path: string } | { reason: string }> => {
    const sent = await uploadAssetFile(UPLOAD_PORTS, { vaultId, name, data }).catch(() => null);
    if (!sent?.ok) return { reason: sent?.reason ?? `Couldn't upload ${name}. Check your connection.` };
    notices.storage ??= sent.notice;
    return sent.asset ? { path: sent.asset.path } : { reason: `Couldn't upload ${name}. Try again.` };
  };

  const made = async (content: string): Promise<Imported> => {
    const { doc, notice } = await create<Created>({ vault_id: vaultId, title, content });
    notices.documents = notice;
    return { doc: { id: doc.id, title: doc.title ?? title }, left, notices };
  };

  const original = await upload(file.name, file);
  if (pdf) {
    if ("reason" in original) throw new UnreadableFile(original.reason);
    if (read.scanned) left.push(`${file.name} is scanned. You can read it here, but search and agents find no text in it.`);
    return made(pdfDocument(original.path, read.markdown));
  }
  if ("reason" in original) left.push(`The text of ${file.name} is in, but not the file itself. ${original.reason}`);

  // One after another: the server picks each a free name from the ones there are.
  const paths = new Map<string, string>();
  for (const [i, { name, data }] of read.pictures.entries()) {
    const sent = await upload(`${title} ${i + 1}${extension(name)}`, data);
    if ("path" in sent) paths.set(name, sent.path);
  }
  const missing = read.unshown + read.pictures.length - paths.size;
  if (missing > 0) left.push(missing === 1 ? `A picture in ${file.name} could not be brought in.` : `${missing} pictures in ${file.name} could not be brought in.`);

  return made(importedText(read, paths, "path" in original ? { name: file.name, path: original.path } : null));
}

/**
 * The address of a file an import kept, or null when there is none the person
 * can open. `target` is the link as the editor follows it: read against the
 * page's address, so `dashboard/documents/assets/Deck.pptx`.
 */
export async function keptFileUrl(vaultId: string, target: string): Promise<string | null> {
  const path = /(?:^|\/)(assets\/[^/]+)$/.exec(target)?.[1];
  if (!path || officeKind(path) === null) return null;
  const { assets } = await api.json<{ assets?: { path: string; url: string | null }[] }>(`/api/v1/assets?${new URLSearchParams({ vault: vaultId, path })}`);
  return assets?.[0]?.url ?? null;
}
