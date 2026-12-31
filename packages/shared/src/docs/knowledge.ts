import { filePathIn, folderOf, normalizePath } from "../folders";

// Which of a vault's documents the dream reads, and, in a team's vault, which
// ones the team can open. The two are one question.
//
// In a vault that is one person's, Knowledge is every document except what they
// put in the Private folder, the dream's own folder, and Markbase's settings
// for the vault (its saved views). So a new file is
// Knowledge wherever it is made, and a vault that was there before the dream
// needs no file moved. In a team's vault Knowledge is only what is in the
// Knowledge folder. Everything else is its author's alone, so nothing is shared
// because nobody put it anywhere, except the templates in the dream's folder,
// which the team writes together. docs.shared_in_team() is that rule in the
// database, which is what enforces it. Where a document is is the whole answer: there is no flag
// beside it to disagree with. Publishing to the web is something else: that
// decides who can read a document, this what the dream learns from.

/** What people call the part the dream reads. */
export const KNOWLEDGE = "Knowledge";

/** Whose a vault is: one person's, or a team's. */
export type VaultKind = "personal" | "team";

/** At the vault's root: what the dream never reads. */
export const PRIVATE_FOLDER = "Private";

/** Where the dream puts a new file of its own. A person may move it from there. */
export const DREAM_FOLDER = "dream";

/**
 * What a vault's index is called: the one file the dream keeps for agents, who
 * read it first. Not a page: it is never published or shared.
 */
export const INDEX_NAME = "__index__";
export const INDEX_PATH = `${DREAM_FOLDER}/${INDEX_NAME}.md`;

/** Is this path the dream's folder, or in it? */
export function inDreamFolder(path: string): boolean {
  return `${normalizePath(path)}/`.startsWith(`${DREAM_FOLDER}/`);
}

/** In the dream's folder: files people lay out for it to fill in (templates.ts). */
const TEMPLATES = `${DREAM_FOLDER}/Template/`;

/** Is this file one that says how another is laid out? To the letter, as docs.shared_in_team() reads it. */
export const isTemplate = (path: string | null | undefined): boolean => (path ?? "").startsWith(TEMPLATES);

/** Is this path the Private folder, or in it? In any case: on a Mac "private" and "Private" are one folder. */
export function inPrivate(path: string | null | undefined): boolean {
  return `${normalizePath(path ?? "")}/`.toLowerCase().startsWith(`${PRIVATE_FOLDER.toLowerCase()}/`);
}

/** Where a vault keeps Markbase's own files about it, such as saved views. */
const SETTINGS = ".markbase/";

const TEAM_KNOWLEDGE = `${KNOWLEDGE}/`;

/** Does the dream read a person's document at this path? One with no path yet is at the vault's root. */
export function inKnowledge(path: string | null | undefined, kind: VaultKind): boolean {
  // To the letter, as the database reads it: a path written any other way is private.
  if (kind === "team") return (path ?? "").startsWith(TEAM_KNOWLEDGE);
  return !inPrivate(path) && !inDreamFolder(path ?? "") && !normalizePath(path ?? "").startsWith(SETTINGS);
}

/** Is a person's document at this path kept from the dream and, in a team's vault, from the team? */
export function isPrivate(path: string | null | undefined, kind: VaultKind): boolean {
  return kind === "team" ? !inKnowledge(path, kind) && !isTemplate(path) : inPrivate(path);
}

/** A path without the folder that says which of the two it is in. */
function bare(path: string, kind: VaultKind): string {
  if (inPrivate(path)) return normalizePath(path).slice(PRIVATE_FOLDER.length + 1);
  return kind === "team" && inKnowledge(path, kind) ? normalizePath(path.slice(TEAM_KNOWLEDGE.length)) : normalizePath(path);
}

/** Where a document goes when it is made private. Its folders come along, so moving it back puts it where it was. */
export function intoPrivate(path: string, kind: VaultKind): string {
  return inPrivate(path) ? normalizePath(path) : filePathIn(PRIVATE_FOLDER, bare(path, kind));
}

/** Where a document goes when it is moved to Knowledge. */
export function intoKnowledge(path: string, kind: VaultKind): string {
  return kind === "team" ? filePathIn(KNOWLEDGE, bare(path, kind)) : bare(path, kind);
}

/** Would making `folder` a vault of its own let that vault's dream read this document, which this vault's does not? */
export function knowledgeOnceVault(path: string | null, folder: string, kind: VaultKind): boolean {
  const root = normalizePath(folder);
  const at = normalizePath(path ?? "");
  return root !== "" && `${folderOf(at)}/`.startsWith(`${root}/`) && !inKnowledge(at, kind) && inKnowledge(at.slice(root.length + 1), "personal");
}
