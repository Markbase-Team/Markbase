import { docToMarkdown, fileKindNamed, imageRefs, markdownToDoc, type FileKind } from "@markbase/shared/docs";
import type { OfficeIssue } from "officeparser/slim";
import { withLists } from "./office-lists";
import { pdfCmaps, pdfWorker } from "./pdfjs";

// The text of a PDF, a Word document or a PowerPoint deck, as markdown: what
// search and agents have of a file that people see as it is.
//
// It is read here, by officeparser, so the file goes nowhere but the person's
// own vault. What that leaves out of Word and PowerPoint lists is put in first
// (office-lists.ts), and what it writes is read and written once by our own
// markdown, so the document is like any other.

/** What a file dialog offers. */
export const OFFICE_ACCEPT = ".pdf,.docx,.pptx";

/** What kind of file to read one as, by its name. Not a document's: `Report.pdf.md` is markdown. */
export const officeKind = (name: string): FileKind | null => (/\.md$/i.test(name) ? null : fileKindNamed(name));

export interface ReadFile {
  markdown: string;
  /** A PDF that is pictures of pages: it has no text to search or to give an agent. */
  scanned: boolean;
}

/** Why a file could not be read, as a sentence for the person. */
export class UnreadableFile extends Error {}

const isOld = (name: string): string | null => (/\.(doc|ppt)$/i.exec(name)?.[1].toLowerCase() ?? null);

function why(name: string, code: string | undefined): string {
  if (code?.startsWith("PASSWORD")) return `${name} has a password. Save a copy without one and import that.`;
  return `${name} could not be read. It may be damaged.`;
}

/** What officeparser always puts first: the file's author and dates, which say when its template was made as often as not. */
const FRONT_MATTER = /^---\n(?:(?:[\w-]+:| ).*\n)+---\n/;

/** Without the rule between two pages or slides, which is where one ended and not where the text does. */
const unpaged = (markdown: string): string => markdown.split("\n").filter((l) => l !== "---").join("\n");

/** Headings of a deck stand under its first slide's title. */
function deckOutline(markdown: string): string {
  const lines = markdown.split("\n");
  const first = lines.findIndex((l) => l.trim());
  return lines.map((l, i) => (i !== first && /^#{1,5} /.test(l) ? `#${l}` : l)).join("\n");
}

/** Read one file. Throws `UnreadableFile`. */
export async function readOfficeFile(file: File): Promise<ReadFile> {
  const { name } = file;
  const old = isOld(name);
  if (old) throw new UnreadableFile(`${name} is in an older format. Save it as .${old}x and import that.`);
  const kind = officeKind(name);
  if (!kind) throw new UnreadableFile(`${name} is not a PDF, Word or PowerPoint file.`);

  const warnings: OfficeIssue[] = [];
  let written: string;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const { OfficeParser } = await import("officeparser/slim");
    const ast = await OfficeParser.parseOffice(kind === "pdf" ? bytes : withLists(bytes, kind), {
      fileType: kind,
      // For the numbers in a chart, which it reads as an attachment. A PDF has none.
      extractAttachments: kind !== "pdf",
      allowRemoteAssets: false,
      ignoreSlideMasters: true,
      ignoreHeadersAndFooters: true,
      onWarning: (w) => warnings.push(w),
      ...(kind === "pdf" && {
        pdfWorkerSrc: pdfWorker(),
        pdfCMapUrl: pdfCmaps(),
      }),
    });
    const { value } = await ast.to("md", {
      ignoreInternalLinks: true,
      generateIds: false,
      maxInlineImageBytes: 0,
      mdConfig: { dialect: "github", fallbackToHtml: false },
    });
    // It escapes a dollar sign for readers that take one for the start of a formula. Ours does not.
    written = value.replace(FRONT_MATTER, "").replaceAll("\\$", "$");
  } catch (e) {
    console.error(`[import] ${kind}:`, e);
    throw new UnreadableFile(why(name, (e as { officeIssue?: OfficeIssue }).officeIssue?.code));
  }
  const scanned = warnings.some((w) => w.code === "PDF_NO_TEXT_EXTRACTED");
  const text = scanned ? "" : kind === "docx" ? written : unpaged(written);
  return { markdown: docToMarkdown(markdownToDoc(withoutImages(kind === "pptx" ? deckOutline(text) : text))), scanned };
}

/** Its pictures are in the file, and none of them has an address. */
function withoutImages(markdown: string): string {
  let out = markdown;
  for (const r of imageRefs(markdown).reverse()) if (r.embed === null) out = out.slice(0, r.start) + out.slice(r.end);
  return out;
}
