import { splitFrontmatter, withFrontmatterOf } from "./markdown";

// A PDF, a Word document or a PowerPoint deck in a vault is a document of its
// own. It is listed, moved, shared and searched like any other, and a person who
// opens it sees its pages.
//
// What is stored is the file, among the vault's assets, and a document that
// names it in its front matter and holds its text. So everything that reads a
// document (search, an agent, the dream) reads these with no case of its own,
// and only the page that shows one and what changes a text ask here what it is.

export type FileKind = "pdf" | "docx" | "pptx";

export interface KeptFile {
  kind: FileKind;
  /** From the vault's root: `/assets/Report.pdf`. */
  path: string;
}

const KEYS: Record<FileKind, string> = { pdf: "pdf_file", docx: "word_file", pptx: "powerpoint_file" };
const KINDS = Object.keys(KEYS) as FileKind[];

/** The file this document is, or null for a document that is its own text. */
export function fileOf(markdown: string): KeptFile | null {
  if (!markdown.startsWith("---") || !KINDS.some((kind) => markdown.includes(KEYS[kind]))) return null;
  const { frontmatter } = splitFrontmatter(markdown);
  for (const kind of KINDS) {
    const path = frontmatter?.[KEYS[kind]];
    if (typeof path === "string" && /^\/./.test(path) && path.toLowerCase().endsWith(`.${kind}`)) return { kind, path };
  }
  return null;
}

/** What kind of file a document is by its title or path, where its text is not at hand. */
export const fileKindNamed = (name: string | null | undefined): FileKind | null =>
  (/\.(pdf|docx|pptx)(\.md)?$/i.exec(name ?? "")?.[1].toLowerCase() as FileKind | undefined) ?? null;

/** The document for a file kept at `path` in the vault, with the text that is in it. */
export function fileDocument(kind: FileKind, path: string, text: string): string {
  return `---\n${KEYS[kind]}: ${JSON.stringify(`/${path}`)}\n---\n\n${text.trim()}\n`;
}

/** That document once its file says something else: its front matter stays. */
export const withFileText = (markdown: string, text: string): string => withFrontmatterOf(`\n${text.trim()}\n`, markdown);

const CALLED: Record<FileKind, string> = { pdf: "a PDF", docx: "a Word document", pptx: "a PowerPoint file" };

/** What whoever tries to change the text beside a file is told: it follows the file, and a change to it alone would be lost. */
export const textFollowsFile = ({ kind }: KeptFile): string =>
  `This is ${CALLED[kind]}. Its text can be read and searched here, and not changed.${kind === "pdf" ? "" : " A person can change it by opening it in Markbase."} Write in another document, and link to this one.`;
