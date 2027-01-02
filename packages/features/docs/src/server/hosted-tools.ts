import { logFailure } from "@markbase/shared/failure";
import { isJsonObject, type Json, type JsonObject } from "@markbase/shared/json";
import { LimitReached } from "@markbase/shared/limits";
import { sendNudges } from "@markbase/server/nudges";
import { applyAnchoredEdit, docToMarkdown, getMarkdown, HOSTED_AGENT_NAME, inDreamFolder, markdownToDoc, fileOf, textFollowsFile } from "@markbase/shared/docs";
import { normalizePath } from "@markbase/shared";
import { atLeast, capabilityFor } from "./auth";
import { indexPropertiesQuietly, editDocCrdt, readDocCrdt } from "./doc-crdt";
import { createDocument, getDocument, listDocumentsForUser, type DocumentListRow } from "./documents";
import { roomForDocument, withinDocumentSize } from "./free-limits";
import { getDocAccess } from "./members";
import { searchVault, searchWords } from "./search-vault";
import { showAtWork } from "./show-agent";
import { nudgeDocText } from "./sync-nudges";
import { isTurfWar } from "./turf-war-page";
import { mayPlace } from "./vaults";
import { markbaseClaude } from "./welcome";

// What Markbase's Claude can do (hosted-agent.ts): the tools Claude Code has
// for files, under the same names and with the same inputs, so that the page
// follows its work the way it follows Claude Code's. The files are the
// documents of one vault, as far as the person it works for can open them, and
// a change to one is an edit like any other agent's: tracked, in its own name.

/** Whom it works for, and where. `headers` are the call's, which say what instance this is. */
export interface HostedWorker {
  userId: string;
  vaultId: string;
  headers: Pick<Headers, "get">;
}

export interface ToolAnswer {
  text: string;
  refused?: true;
  /** The document it made or changed. */
  changed?: string;
}

const MOST_LISTED = 200;
const MOST_FOUND = 8;
/** Characters of a document given at once. */
const MOST_READ = 40_000;
/** Characters shown around what a search found. */
const AROUND = 160;

const text = (description: string) => ({ type: "string", description });
const given = (properties: Record<string, JsonObject>, required = Object.keys(properties)): JsonObject => ({ type: "object", properties, required, additionalProperties: false });

export const HOSTED_TOOLS: { name: string; description: string; input: JsonObject }[] = [
  {
    name: "Glob",
    description: "List the documents of the vault by path, newest change first.",
    input: given({ pattern: text("`*` for all of them, or part of a path with `*` for anything, such as `Launch*` or `Notes/*`.") }),
  },
  { name: "Grep", description: "Search the text of the vault's documents. Gives the closest documents, with the passage found.", input: given({ pattern: text("Words to look for.") }) },
  {
    name: "Read",
    description: "Read a document, as markdown.",
    input: given({ file_path: text("Its path, such as `Launch plan.md`."), offset: { type: "integer", description: "Where to start, in characters, when an earlier answer said there is more." } }, ["file_path"]),
  },
  {
    name: "Write",
    description: "Make a new document, whole. Not for one that exists: change that with Edit.",
    input: given({ file_path: text("Its name in plain words, ending in `.md`, such as `Launch plan.md`."), content: text("All of its markdown, opening with a `#` heading.") }),
  },
  {
    name: "Edit",
    description: "Replace one passage of a document. The person sees it as a tracked change, to accept or reject.",
    input: given({
      file_path: text("The document's path."),
      old_string: text("The passage as Read gave it, markdown and all. It must stand in one place only: take in a little more when it does not."),
      new_string: text("What to put there. To add text, repeat old_string and add to it."),
    }),
  },
];

/** A document open on the person's page, as the tools name it. Null: it is not one of this vault's that they can open. */
export async function hostedDoc(worker: Omit<HostedWorker, "headers">, docId: string): Promise<{ id: string; path: string } | null> {
  const doc = (await documentsOf(worker)).find((d) => d.id === docId);
  return doc ? { id: doc.id, path: pathOf(doc) } : null;
}

const refused = (why: string): ToolAnswer => ({ text: why, refused: true });

/** Where a document is, as the agent names it. A vault's files have a path; a document made on the web may have only its title. */
const pathOf = (doc: Pick<DocumentListRow, "path" | "title">): string => normalizePath(doc.path ?? `${doc.title}.md`).normalize("NFC");

/** A path the agent gave, as a document's: it may lead with a slash, or leave out the ending. */
function wanted(value: Json | undefined): string | null {
  if (typeof value !== "string") return null;
  const path = normalizePath(value.trim()).normalize("NFC");
  if (!path || path.split("/").includes("..")) return null;
  return /\.md$/i.test(path) ? path : `${path}.md`;
}

const documentsOf = ({ userId, vaultId }: Omit<HostedWorker, "headers">) => listDocumentsForUser(userId, vaultId);

async function find(worker: HostedWorker, value: Json | undefined): Promise<DocumentListRow | ToolAnswer> {
  const path = wanted(value);
  if (!path) return refused("Give the document's path, such as `Launch plan.md`.");
  const docs = await documentsOf(worker);
  const doc = docs.find((d) => pathOf(d) === path) ?? docs.find((d) => pathOf(d).toLowerCase() === path.toLowerCase());
  return doc ?? refused(`There is no document at ${path}. Glob lists the ones there are.`);
}

const isAnswer = (found: DocumentListRow | ToolAnswer): found is ToolAnswer => "text" in found;

/** The markdown as it stands now, which the row may be a moment behind. */
async function markdownOf(docId: string): Promise<string | null> {
  const doc = await getDocument(docId);
  return doc && readDocCrdt(doc.id, doc.content, getMarkdown);
}

/** The part of a text where one of the words is, on one line. */
function passage(markdown: string, words: readonly string[]): string {
  const low = markdown.toLowerCase();
  const at = Math.max(0, Math.min(...words.map((w) => low.indexOf(w)).filter((i) => i >= 0), markdown.length));
  const from = at === markdown.length ? 0 : Math.max(0, at - AROUND / 2);
  return markdown.slice(from, from + AROUND).replace(/\s+/g, " ").trim();
}

async function glob(worker: HostedWorker, { pattern }: JsonObject): Promise<ToolAnswer> {
  const asked = typeof pattern === "string" ? pattern.trim() : "";
  const like = new RegExp(asked.split(/\*+/).map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*"), "i");
  const paths = (await documentsOf(worker)).map(pathOf).filter((p) => like.test(p));
  if (paths.length === 0) return { text: asked && asked !== "*" ? `No document's path has ${asked} in it.` : "The vault has no documents yet." };
  const more = paths.length > MOST_LISTED ? `\n… and ${paths.length - MOST_LISTED} more. Give a narrower pattern.` : "";
  return { text: paths.slice(0, MOST_LISTED).join("\n") + more };
}

async function grep(worker: HostedWorker, { pattern }: JsonObject): Promise<ToolAnswer> {
  const words = searchWords(typeof pattern === "string" ? pattern : "");
  if (words.length === 0) return refused("Give the words to look for.");
  const [ids, docs] = await Promise.all([searchVault(worker.vaultId, words, { dream: null, skip: 0, most: MOST_LISTED }), documentsOf(worker)]);
  // Only what this person can open.
  const theirs = new Map(docs.map((d) => [d.id, d]));
  const found = ids.flatMap((id) => theirs.get(id) ?? []).slice(0, MOST_FOUND);
  if (found.length === 0) return { text: "Nothing in the vault has these words." };
  const lines = await Promise.all(found.map(async (doc) => `${pathOf(doc)}: ${passage((await markdownOf(doc.id)) ?? "", words)}`));
  return { text: lines.join("\n") };
}

async function read(worker: HostedWorker, { file_path, offset }: JsonObject): Promise<ToolAnswer> {
  const doc = await find(worker, file_path);
  if (isAnswer(doc)) return doc;
  const shown = (await canEdit(worker, doc)) ? showAtWork(doc.id, HOSTED_AGENT_NAME, "reading") : null;
  const markdown = (await markdownOf(doc.id)) ?? "";
  await shown;
  const from = typeof offset === "number" && offset > 0 ? Math.floor(offset) : 0;
  const part = markdown.slice(from, from + MOST_READ);
  if (!part) return { text: from ? "There is no more." : "(This document is empty.)" };
  const end = from + part.length;
  return { text: end < markdown.length ? `${part}\n\n(There is more: read on with offset ${end}.)` : part };
}

async function canEdit({ userId }: HostedWorker, doc: Pick<DocumentListRow, "id" | "owner_id">): Promise<boolean> {
  const access = await getDocAccess(doc.id, userId);
  const capability = capabilityFor({ ownerId: doc.owner_id, actor: markbaseClaude(userId), memberCapability: access?.capability ?? null, guestCapability: null });
  return capability !== null && atLeast(capability, "editor") && !isTurfWar(doc.id);
}

async function write(worker: HostedWorker, { file_path, content }: JsonObject): Promise<ToolAnswer> {
  const path = wanted(file_path);
  if (!path || typeof content !== "string" || !content.trim()) return refused("Give the document's name and its text.");
  if (inDreamFolder(path)) return refused("That folder is the dream's. Put the document somewhere else.");
  if (!(await mayPlace(worker.vaultId, path, worker.userId))) return refused("They may not add to that folder of this team's vault. Put the document somewhere else.");
  if ((await documentsOf(worker)).some((d) => pathOf(d).toLowerCase() === path.toLowerCase())) return refused(`${path} exists already. Read it and change it with Edit, or choose another name.`);
  const markdown = docToMarkdown(markdownToDoc(content));
  await roomForDocument(worker.headers, worker.vaultId, worker.userId, markdown);
  const made = await createDocument({
    title: path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/i, ""),
    content: markdown,
    owner_id: worker.userId,
    by: markbaseClaude(worker.userId),
    path,
    vault_id: worker.vaultId,
  });
  await Promise.all([indexPropertiesQuietly(made.id, made.content), sendNudges([worker.userId], "structure").catch(() => undefined)]);
  return { text: `Saved as ${path}.`, changed: made.id };
}

/** What an edit is refused with. Thrown inside the change, so that nothing is saved. */
class EditRefused extends Error {}

async function edit(worker: HostedWorker, { file_path, old_string: quote, new_string: insert }: JsonObject): Promise<ToolAnswer> {
  if (typeof quote !== "string" || !quote.trim() || typeof insert !== "string") return refused("Give the passage to replace, and what to put there.");
  const listed = await find(worker, file_path);
  if (isAnswer(listed)) return listed;
  const doc = await getDocument(listed.id);
  if (!doc || !(await canEdit(worker, doc))) return refused("They can read this document but not change it.");
  const file = fileOf(doc.content);
  if (file) return refused(textFollowsFile(file));
  const shown = showAtWork(doc.id, HOSTED_AGENT_NAME, "writing", { quote });
  try {
    await withinDocumentSize(
      worker.headers,
      doc.owner_id,
      (y) => {
        const markdown = getMarkdown(y);
        const at = markdown.indexOf(quote);
        if (at >= 0 && markdown.indexOf(quote, at + 1) >= 0) throw new EditRefused("That passage stands in more than one place. Take in a little more of the text around it.");
        applyAnchoredEdit(y, { quote, insert, read: null });
      },
      (change) => editDocCrdt(doc.id, doc.content, { actor: markbaseClaude(worker.userId) }, change)
    );
  } catch (e) {
    if (e instanceof EditRefused) return refused(e.message);
    if (e instanceof Error && /anchor not found/i.test(e.message)) return refused("That passage is not in the document as it stands. Read it again: someone may have changed it.");
    throw e;
  } finally {
    await shown;
    await showAtWork(doc.id, HOSTED_AGENT_NAME, "here");
  }
  await nudgeDocText(doc.id, worker.userId);
  return { text: "Done. It shows as a tracked change.", changed: doc.id };
}

const TOOLS: Record<string, (worker: HostedWorker, input: JsonObject) => Promise<ToolAnswer>> = { Glob: glob, Grep: grep, Read: read, Write: write, Edit: edit };

/** Do what the agent called for. What goes wrong is an answer too: it is the agent that has to go on. */
export async function runHostedTool(worker: HostedWorker, name: string, input: Json | undefined): Promise<ToolAnswer> {
  const tool = Object.hasOwn(TOOLS, name) ? TOOLS[name] : null;
  if (!tool || !isJsonObject(input)) return refused("There is no such tool.");
  try {
    return await tool(worker, input);
  } catch (e) {
    if (e instanceof LimitReached) return refused(e.refusal.error);
    logFailure(`hosted agent ${name}`, e as Error);
    return refused("That did not work, on our side. Try once more, or go on without it.");
  }
}
