import { randomUUID } from "node:crypto";
import { DREAM_FOLDER, getMarkdown, setMarkdown, INDEX_PATH } from "@markbase/shared/docs";
import { citationQuotesAt } from "@markbase/shared/docs/citations";
import { linesOf } from "@markbase/shared/docs/markdown";
import type { Actor } from "./auth";
import { editDocCrdt, readDocCrdt } from "./doc-crdt";
import { getDocument } from "./documents";
import { forgetPage } from "./dream-changes";
import { dreamFiles, livePages, saveDreamPage, stillInKnowledge } from "./dream-files";
import { runsOf } from "./dream-runs";
import { searchVault, searchWords } from "./search-vault";

// An agent's good answer, kept as a page of the dream's, so that the next
// person who asks finds it. It is held to what the dream's own pages are held
// to: every line rests on the exact words of a document in Knowledge, and a
// page is short. Before a new page is made the agent sees the closest ones, to
// add to one of them. The next dream looks after it like the pages it wrote.

/** The most lines a page may have. Markdream's own limit (PAGE_LINES). */
export const ANSWER_LINES = 40;
/** Answers one vault keeps between two dreams: nobody has tidied them yet. */
export const ANSWERS_BETWEEN_DREAMS = 10;
const CLOSEST = 5;

const LINK = /\[((?:[^[\]\n]|\[[^[\]\n]*\])*)\]\(<?([^()\s<>]+)>?\)/g;
const HEADING = /^#{1,6}\s/;
const SEE_ALSO = /^(?:[-*]\s+)?see also:?\s+\[\[/i;

export interface SavedAnswer {
  title: string;
  /** Markdown whose lines cite documents as [title](id): "exact words". */
  content: string;
  /** The document of the page to add it to. Null makes a page. */
  page: string | null;
  /** The agent saw the closest pages, and none of them is about this. */
  separate: boolean;
}

/** A page as the agent is told of it. */
type Page = { docId: string; title: string };

export type SaveOutcome =
  | { saved: string }
  /** It was not saved: what to put right, in words for the agent. */
  | { problems: string[] }
  | { refused: "similar_pages"; pages: Page[] }
  | { refused: "no_such_page" | "name_taken" | "deleted_by_person" | "too_many_answers" };

const flat = (text: string) => text.replace(/\s+/g, " ").trim();

/** The documents a line cites, and the words it quotes from each. */
function citesIn(line: string): { id: string; quotes: string[] }[] {
  return [...line.matchAll(LINK)].flatMap((m) => {
    const quoted = citationQuotesAt(line.slice(m.index + m[0].length));
    return quoted ? [{ id: m[2], quotes: quoted.quotes }] : [];
  });
}

/** What keeps a text from being a page, a sentence each. `texts`: the documents it may cite, by id. */
export function answerProblems(added: readonly string[], whole: readonly string[], texts: ReadonlyMap<string, string>): string[] {
  const problems: string[] = [];
  for (const line of added) {
    if (!line.trim() || HEADING.test(line) || SEE_ALSO.test(line)) continue;
    const cites = citesIn(line);
    if (cites.length === 0) problems.push(`This line cites no document. End it with [title](document id): "exact words": ${line}`);
    for (const { id, quotes } of cites) {
      const text = texts.get(id);
      if (text === undefined) problems.push(`${id} is not a document in this vault's Knowledge, so a page cannot cite it: ${line}`);
      else for (const quote of quotes) if (!text.includes(flat(quote))) problems.push(`"${quote}" is not in document ${id}, word for word: ${line}`);
    }
  }
  if (new Set(whole.flatMap(citesIn).map((c) => c.id)).size < 2) problems.push("It draws on one document, which says it already. Save an answer only when it draws on two or more.");
  const lines = whole.filter((l) => l.trim()).length;
  if (lines > ANSWER_LINES) problems.push(`A page has at most ${ANSWER_LINES} lines, and this would have ${lines}. Keep what matters most.`);
  return problems;
}

/** The lines added to a page, before the line of links that ends it. */
function withAdded(page: readonly string[], added: readonly string[]): string[] {
  const end = page.findLastIndex((l) => l.trim());
  const at = end >= 0 && SEE_ALSO.test(page[end]) ? end : end + 1;
  return [...page.slice(0, at), ...(page[at - 1]?.trim() ? [""] : []), ...added, "", ...page.slice(at)];
}

const slugOf = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "");

/** Save an answer as a page of the vault's, or add it to one. `idOf`: the document a link leads to, given its address. `room` throws when the vault is full. */
export async function saveAnswer(vaultId: string, by: Actor, answer: SavedAnswer, idOf: (href: string) => string, room: () => Promise<string | null>): Promise<SaveOutcome> {
  const title = flat(answer.title);
  const given = linesOf(answer.content.trim());
  if (/^#\s/.test(given[0]) && flat(given[0].slice(1)) === title) given.shift();
  // The dream knows a document by its id.
  const added = linesOf(given.join("\n").trim()).map((l) => l.replace(LINK, (_, label: string, href: string) => `[${label}](${idOf(href)})`));

  const pages = await livePages(vaultId);
  const live = pages.filter((p) => !p.moved && p.path !== INDEX_PATH);
  const target = answer.page === null ? null : live.find((p) => p.docId === answer.page);
  if (target === undefined) return { refused: "no_such_page" };
  const row = target && (await getDocument(target.docId));
  const whole = row ? withAdded(linesOf(await readDocCrdt(row.id, row.content, getMarkdown)), added) : added;

  const cited = [...new Set(added.flatMap(citesIn).map((c) => c.id))].filter((id) => /^[0-9a-f-]{36}$/i.test(id));
  const allowed = cited.length ? await stillInKnowledge(vaultId, cited) : new Map<string, string>();
  const texts = new Map<string, string>();
  for (const id of allowed.keys()) {
    const doc = await getDocument(id);
    if (doc) texts.set(id, flat(await readDocCrdt(id, doc.content, getMarkdown)));
  }
  const problems = answerProblems(added, whole, texts);
  if (problems.length > 0) return { problems };

  if (row) {
    // Someone may have changed the page since it was read, so it is added to the page as it is now.
    await editDocCrdt(row.id, row.content, { actor: by }, (doc) => setMarkdown(doc, withAdded(linesOf(getMarkdown(doc)), added).join("\n").trim()));
    await forgetPage(vaultId, row.id);
    return { saved: row.id };
  }

  const id = randomUUID();
  const path = `${DREAM_FOLDER}/${slugOf(title) || `answer-${id.slice(0, 8)}`}.md`;
  const files = [...(await dreamFiles(vaultId)).values()];
  const same = files.filter((f) => f.path === path);
  if (same.some((f) => !f.deleted_at)) return { refused: "name_taken" };
  if (same.length > 0) return { refused: "deleted_by_person" };
  if (!answer.separate) {
    const near = await searchVault(vaultId, searchWords(title), { dream: true, skip: 0, most: CLOSEST });
    const closest = near.flatMap((doc) => live.find((p) => p.docId === doc) ?? []);
    if (closest.length > 0) return { refused: "similar_pages", pages: closest.map(({ docId, title: name }) => ({ docId, title: name })) };
  }
  // A run saves its pages before it ends, so what came after is not the dream's.
  const tidied = Date.parse((await runsOf(vaultId)).find((run) => run.status === "completed")?.ended_at ?? "1970-01-01");
  if (files.filter((f) => !f.deleted_at && f.path !== INDEX_PATH && Date.parse(f.created_at) > tidied).length >= ANSWERS_BETWEEN_DREAMS) return { refused: "too_many_answers" };
  await room();
  const made = await saveDreamPage(vaultId, { id, title, content: added.join("\n"), path, by });
  if (made.outcome === "trashed") return { refused: "deleted_by_person" };
  await forgetPage(vaultId, made.docId);
  return { saved: made.docId };
}
