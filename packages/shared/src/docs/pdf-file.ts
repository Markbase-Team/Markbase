import { splitFrontmatter } from "./markdown";

// A PDF in a vault is a document of its own. It is listed, moved, shared and
// searched like any other, and a person who opens it sees its pages.
//
// What is stored is the file, among the vault's assets, and a document that
// names it in its front matter and holds the text of its pages. So everything
// that reads a document (search, an agent, the dream) reads a PDF with no case
// of its own, and only the page that shows one and what changes a text ask
// here whether it is one.

const KEY = "pdf_file";

/** The PDF this document is, as its path from the vault's root (`/assets/Report.pdf`), or null for any other document. */
export function pdfFileOf(markdown: string): string | null {
  if (!markdown.startsWith("---") || !markdown.includes(KEY)) return null;
  const file = splitFrontmatter(markdown).frontmatter?.[KEY];
  return typeof file === "string" && /^\/.+\.pdf$/i.test(file) ? file : null;
}

/** Is this a PDF's name, going by the title or path of its document, where its text is not at hand? */
export const isPdfName = (name: string | null | undefined): boolean => /\.pdf(\.md)?$/i.test(name ?? "");

/** The document for a PDF filed at `path` in the vault, with the text of its pages. */
export function pdfDocument(path: string, text: string): string {
  return `---\n${KEY}: ${JSON.stringify(`/${path}`)}\n---\n\n${text.trim()}\n`;
}

/** What someone who tries to change the text of a PDF is told. */
export const PDF_IS_READ_ONLY = "This is a PDF. Its text can be read and searched, and not changed. Write in another document, and link to this one.";
