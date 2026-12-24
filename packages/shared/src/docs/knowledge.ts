import { filePathIn, folderOf, normalizePath } from "../folders";

// Which of a vault's documents the dream reads. In a vault that is one
// person's, that is Knowledge: every document except what they put in the
// Private folder, and the dream's own folder. So a new file is Knowledge
// wherever it is made, and a vault that was there before the dream needs no
// file moved. Where a document is is the whole answer: there is no flag
// beside it to disagree with. Publishing to the web is something else: that
// decides who can read a document, this what the dream learns from.

/** What people call the part the dream reads. */
export const KNOWLEDGE = "Knowledge";

/** At the vault's root: what the dream never reads. */
export const PRIVATE_FOLDER = "Private";

/** Where the dream puts a new file of its own. A person may move it from there. */
export const DREAM_FOLDER = "dream";

/** Is this path the dream's folder, or in it? */
export function inDreamFolder(path: string): boolean {
  return `${normalizePath(path)}/`.startsWith(`${DREAM_FOLDER}/`);
}

/** Is this path the Private folder, or in it? In any case: on a Mac "private" and "Private" are one folder. */
export function inPrivate(path: string | null | undefined): boolean {
  return `${normalizePath(path ?? "")}/`.toLowerCase().startsWith(`${PRIVATE_FOLDER.toLowerCase()}/`);
}

/** Does the dream read a document at this path? One with no path yet is at the vault's root. */
export function inKnowledge(path: string | null | undefined): boolean {
  return !inPrivate(path) && !inDreamFolder(path ?? "");
}

/** Where a document goes when it is made private. Its folders come along, so moving it back puts it where it was. */
export function intoPrivate(path: string): string {
  return inPrivate(path) ? normalizePath(path) : filePathIn(PRIVATE_FOLDER, path);
}

/** Where a document goes when it is moved out of Private. */
export function outOfPrivate(path: string): string {
  return inPrivate(path) ? normalizePath(path).slice(PRIVATE_FOLDER.length + 1) : normalizePath(path);
}

/** Would making `folder` a vault of its own let that vault's dream read this document, which this vault's does not? */
export function knowledgeOnceVault(path: string | null, folder: string): boolean {
  const root = normalizePath(folder);
  const at = normalizePath(path ?? "");
  return root !== "" && `${folderOf(at)}/`.startsWith(`${root}/`) && !inKnowledge(at) && inKnowledge(at.slice(root.length + 1));
}
