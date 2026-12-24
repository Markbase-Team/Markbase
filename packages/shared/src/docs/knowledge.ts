import { filePathIn, folderOf, normalizePath } from "../folders";

// A vault's Knowledge folder: what the dream reads. A document is personal
// until someone moves it in, and personal again once they move it out. It is
// a folder like any other, so where a document is is the whole answer: there
// is no flag beside it to disagree with. Publishing to the web is something
// else: that decides who can read a document, this what the dream learns from.

/** At the vault's root. */
export const KNOWLEDGE_FOLDER = "Knowledge";

/** Where the dream puts a new file of its own. A person may move it from there. */
export const DREAM_FOLDER = "dream";

/** Is this path the dream's folder, or in it? */
export function inDreamFolder(path: string): boolean {
  return `${normalizePath(path)}/`.startsWith(`${DREAM_FOLDER}/`);
}

/** Is a document at this path in the vault's Knowledge folder? */
export function inKnowledge(path: string | null | undefined): boolean {
  return normalizePath(path ?? "").startsWith(`${KNOWLEDGE_FOLDER}/`);
}

/** Where a document goes when it is moved in. Its folders come along, so moving it out puts it back. */
export function intoKnowledge(path: string): string {
  return inKnowledge(path) ? normalizePath(path) : filePathIn(KNOWLEDGE_FOLDER, path);
}

/** Where a document goes when it is moved out. */
export function outOfKnowledge(path: string): string {
  return inKnowledge(path) ? normalizePath(path).slice(KNOWLEDGE_FOLDER.length + 1) : normalizePath(path);
}

/** Would making `folder` a vault of its own put this document in the new vault's Knowledge folder? */
export function knowledgeOnceVault(path: string | null, folder: string): boolean {
  const root = normalizePath(folder);
  const at = normalizePath(path ?? "");
  return root !== "" && folderOf(at).startsWith(`${root}/`) && inKnowledge(at.slice(root.length + 1));
}
