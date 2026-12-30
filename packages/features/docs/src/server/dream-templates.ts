import { createHash } from "node:crypto";
import { filledFolder, filledPath, filledWithout, getMarkdown, splitFrontmatter } from "@markbase/shared/docs";
import { readDocCrdt } from "./doc-crdt";
import { takenOf } from "./dream-changes";
import { dreamFiles, placesTaken, saveDreamPage, templateRows } from "./dream-files";
import type { MarkdreamAgentResult } from "./markdream";

// Files the dream fills in from templates of people's (which files those are:
// `isFilledIn` in @markbase/shared/docs). A filled file is a page of the
// dream's like any other: what changes on it is a revision a person accepts
// or rejects, and one a person put in the trash is not made again.

/** What a run is told of a file to fill in. */
export interface DreamTemplate {
  /** The template's document. */
  id: string;
  title: string;
  text: string;
  /** Where the filled file is, or goes. */
  path: string;
  /** It changed since the last run, or that one did not come to it. */
  changed?: true;
  /** The page's id of the filled file, and what it says now. */
  page: string;
  filled: string | null;
}

/** The page id of the file filled in from a template, the same on every run. */
export function filledPageId(templateId: string): string {
  const hex = createHash("sha256").update(`filled:${templateId}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** Of these documents, is one a template the dream fills a file in from? */
export async function hasTemplate(vaultId: string, docIds: readonly string[]): Promise<boolean> {
  return (await templateRows(vaultId)).some((t) => docIds.includes(t.id));
}

/** What a run is to fill in: every template, but one whose file a person deleted, or whose place has a file of theirs. */
export async function dreamTemplates(vaultId: string): Promise<DreamTemplate[]> {
  const rows = await templateRows(vaultId);
  if (rows.length === 0) return [];
  const [files, changed, taken] = await Promise.all([dreamFiles(vaultId), takenOf(vaultId, rows.map((r) => r.id)), placesTaken(vaultId, rows.map((r) => filledPath(r.path)))]);
  const templates: DreamTemplate[] = [];
  for (const { id, title, path, content } of rows) {
    const page = filledPageId(id);
    const file = files.get(page);
    if (file ? file.deleted_at !== null : taken.has(filledPath(path))) continue;
    templates.push({
      id,
      title,
      text: await readDocCrdt(id, content, getMarkdown),
      path: file?.path ?? filledPath(path),
      ...(changed.has(id) && { changed: true as const }),
      page,
      filled: file ? await readDocCrdt(file.id, file.content, getMarkdown) : null,
    });
  }
  return templates;
}

const isBlank = (text: string): boolean => !splitFrontmatter(text).body.trim();

/** Save the files a run filled in, without what the documents in `leaveOut` said. Says which pages changed, and which templates the run did not come to. */
export async function saveFilled(vaultId: string, { filled = [], templates }: Pick<MarkdreamAgentResult, "filled" | "templates">, leaveOut: readonly string[]): Promise<{ pages: string[]; left: string[] }> {
  // A program that knows nothing of templates leaves none behind.
  if (!templates) return { pages: [], left: [] };
  const known = new Map((await dreamTemplates(vaultId)).map((t) => [t.id, t]));
  const pages: string[] = [];
  for (const { template, text, base } of filled) {
    const t = known.get(template);
    // It was deleted or moved during the run.
    if (!t) continue;
    const clean = (now: string) => filledWithout(now, leaveOut);
    if (base === undefined && isBlank(clean(text))) continue;
    await saveDreamPage(vaultId, { id: t.page, title: t.title, content: clean(text), path: t.path, ...(base === undefined ? {} : { base }), clean });
    pages.push(t.page);
  }
  const done = new Set(templates);
  return { pages, left: [...known.keys()].filter((id) => !done.has(id)) };
}

/** The page ids of the files that are filled in from the vault's templates. */
export async function filledPages(vaultId: string): Promise<Set<string>> {
  return new Set((await templateRows(vaultId)).map((t) => filledPageId(t.id)));
}

/** The lines of the index that lead to the filled files, a folder each: people laid these out, so they come first. */
export async function filledLines(vaultId: string): Promise<{ lines: string[]; ids: string[] }> {
  const rows = await templateRows(vaultId);
  if (rows.length === 0) return { lines: [], ids: [] };
  const files = await dreamFiles(vaultId);
  const folders = new Map<string, string[]>();
  const ids: string[] = [];
  for (const t of rows) {
    const file = files.get(filledPageId(t.id));
    if (!file || file.deleted_at || isBlank(await readDocCrdt(file.id, file.content, getMarkdown))) continue;
    ids.push(file.id);
    const folder = filledFolder(t.path);
    folders.set(folder, [...(folders.get(folder) ?? []), `[${file.title.replace(/[[\]]/g, "").replace(/\s+/g, " ").trim() || "Untitled"}](${file.id})`]);
  }
  return { lines: [...folders].map(([folder, links]) => `- ${folder ? `${folder}, read` : "Read"} this first: ${links.join(", ")}`), ids };
}
