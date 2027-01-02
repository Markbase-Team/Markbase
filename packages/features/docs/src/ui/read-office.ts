import { docToMarkdown, imageRefs, leadingH1, markdownToDoc, rewriteImageRefs } from "@markbase/shared/docs";
import type { OfficeAttachment, OfficeIssue } from "officeparser/slim";
import { withLists } from "./office-lists";
import { pdfCmaps, pdfWorker } from "./pdfjs";

// A PDF, a Word document or a PowerPoint deck, read into markdown.
//
// It is read here, by officeparser, so the file goes nowhere but the person's
// own vault. What that leaves out of Word and PowerPoint lists is put in first
// (office-lists.ts), and what it writes is read and written once by our own
// markdown, so the document is like any other.

export type OfficeKind = "pdf" | "docx" | "pptx";

/** What a file dialog offers. */
export const OFFICE_ACCEPT = ".pdf,.docx,.pptx";

export function officeKind(name: string): OfficeKind | null {
  return (/\.(pdf|docx|pptx)$/i.exec(name)?.[1].toLowerCase() as OfficeKind | undefined) ?? null;
}

/** A file's name without its extension: what the document is called. */
export const stemOf = (name: string): string => name.replace(/\.[^.]+$/, "");

export interface Picture {
  /** What the markdown calls it: `![](image1.png)`. */
  name: string;
  data: Blob;
}

export interface ReadFile {
  markdown: string;
  pictures: Picture[];
  /** A PDF that is pictures of pages: it has no text to search or to give an agent. */
  scanned: boolean;
  /** How many pictures no browser can show (a Windows metafile, a TIFF), which are not in the markdown. */
  unshown: number;
}

/** Why a file could not be read, as a sentence for the person. */
export class UnreadableFile extends Error {}

const SHOWN = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/svg+xml"]);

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

const bytesOf = (base64: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

/** Read one file. Throws `UnreadableFile`. */
export async function readOfficeFile(file: File): Promise<ReadFile> {
  const { name } = file;
  const old = isOld(name);
  if (old) throw new UnreadableFile(`${name} is in an older format. Save it as .${old}x and import that.`);
  const kind = officeKind(name);
  if (!kind) throw new UnreadableFile(`${name} is not a PDF, Word or PowerPoint file.`);

  const warnings: OfficeIssue[] = [];
  let attachments: OfficeAttachment[];
  let written: string;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const { OfficeParser } = await import("officeparser/slim");
    const ast = await OfficeParser.parseOffice(kind === "pdf" ? bytes : withLists(bytes, kind), {
      fileType: kind,
      // A PDF is shown as it is, so only its text is read.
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
    attachments = ast.attachments;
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
  if (kind === "pdf") {
    const scanned = warnings.some((w) => w.code === "PDF_NO_TEXT_EXTRACTED");
    const text = scanned ? "" : withoutImages(unpaged(written), () => true);
    return { markdown: docToMarkdown(markdownToDoc(text)), pictures: [], unshown: 0, scanned };
  }

  const byName = new Map(attachments.map((a) => [a.name, a]));
  const pictures = new Map<string, Picture>();
  let unshown = 0;
  let markdown = kind === "pptx" ? deckOutline(unpaged(written)) : written;
  markdown = withoutImages(markdown, (target) => {
    const a = byName.get(target);
    if (a && SHOWN.has(a.mimeType)) {
      if (!pictures.has(target)) pictures.set(target, { name: target, data: new Blob([bytesOf(a.data)], { type: a.mimeType }) });
      return false;
    }
    unshown++;
    return true;
  });
  return { markdown: docToMarkdown(markdownToDoc(markdown)), pictures: [...pictures.values()], unshown, scanned: false };
}

/** The markdown without the images `gone` picks. */
export function withoutImages(markdown: string, gone: (target: string) => boolean): string {
  let out = markdown;
  for (const r of imageRefs(markdown).reverse()) {
    if (r.embed === null && gone(r.target)) out = out.slice(0, r.start) + out.slice(r.end);
  }
  return out;
}

/** The document's text once its files are in the vault: `paths` says where each picture is, and `original` where the file itself is. */
export function importedText(read: Pick<ReadFile, "markdown">, paths: ReadonlyMap<string, string>, original: { name: string; path: string } | null): string {
  const text = rewriteImageRefs(
    withoutImages(read.markdown, (t) => !paths.has(t)),
    (t) => paths.get(t) ?? null
  ).trim();
  if (!original) return `${text}\n`;
  const from = `Imported from [${original.name.replace(/[[\]\\]/g, "\\$&")}](<${original.path}>).`;
  if (leadingH1(text) === null) return `${from}\n\n${text}\n`;
  const [title, ...rest] = text.split("\n");
  return `${[title, "", from, ...rest].join("\n")}\n`;
}
