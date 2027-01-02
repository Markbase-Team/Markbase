import type { StreamChunk } from "@markbase/agent";
import { isJsonObject, type Json } from "@markbase/shared/json";
import { documentOfFile } from "./first-document";
import { stepFile, stepKind } from "./agent-steps";

// The page follows the agent in view: the document it changes opens in a tab of
// the agent's own (the `follow` action of workspace-tabs.ts). Here is what of
// its answer says which document that is, and whether the person is busy, since
// a page must not move under someone who is typing in it.

/** A document an agent is changing: a file, or a document by its id. */
export interface AgentEdit {
  file: string | null;
  docId: string | null;
  /** The change is made: a new file is a document soon. */
  saved: boolean;
}

/** A document made with docs_createDoc has its id only in the answer. */
function madeId(content: string): string | null {
  try {
    const answer = JSON.parse(content) as Json;
    const doc = isJsonObject(answer) ? answer.doc : null;
    return isJsonObject(doc) && typeof doc.id === "string" ? doc.id : null;
  } catch {
    return null;
  }
}

/**
 * Reads one conversation's chunks and answers the edit each tells of. Undefined
 * where there is nothing new, null for an edit that failed.
 */
export function agentEdits(): (chunk: StreamChunk) => AgentEdit | null | undefined {
  const steps = new Map<string, AgentEdit>();
  return (chunk) => {
    if (chunk.type === "tool_use" || chunk.type === "subagent_tool_use") {
      const kind = stepKind(chunk.name);
      if (kind !== "edit" && kind !== "write") return undefined;
      const { id } = chunk.input;
      const edit = { file: stepFile(chunk), docId: typeof id === "string" && id ? id : null, saved: false };
      const before = steps.get(chunk.id);
      steps.set(chunk.id, edit);
      // A step is told again and again while its text is being written.
      const told = before?.file === edit.file && before.docId === edit.docId;
      return told || (!edit.file && !edit.docId) ? undefined : edit;
    }
    if (chunk.type === "tool_result" || chunk.type === "subagent_tool_result") {
      const edit = steps.get(chunk.id);
      if (!edit) return undefined;
      steps.delete(chunk.id);
      if (chunk.isError) return null;
      const docId = edit.docId ?? (edit.file ? null : madeId(chunk.content));
      return edit.file || docId ? { ...edit, docId, saved: true } : undefined;
    }
    return undefined;
  };
}

const MARKDOWN = /\.md$/i;
export const isMarkdown = (file: string): boolean => MARKDOWN.test(file);

/**
 * The document of a file an agent changes. `dir` is the vault's folder on this
 * computer: with it the path must be the document's own, since a new
 * `work/Plan.md` is not the `Plan.md` that is there already.
 */
export function editedDocument<T extends { path?: string | null }>(docs: readonly T[], file: string, dir: string | null): T | null {
  const at = file.normalize("NFC").replaceAll("\\", "/");
  if (!dir) return documentOfFile(docs, at);
  const root = `${dir.normalize("NFC").replaceAll("\\", "/").replace(/\/+$/, "")}/`;
  const path = at.startsWith(root) ? at.slice(root.length) : at;
  return docs.find((d) => d.path?.normalize("NFC") === path) ?? null;
}

/** Nobody is moved off a page this soon after they typed in it, nor the page under them this soon after they scrolled it. */
const BUSY_MS = 10_000;
/** How long after the agent's change a page it is on still goes to it: an edit to a file takes a moment to get here. */
const WATCH_MS = 20_000;

let typedAt = -Infinity;
let scrolledAt = -Infinity;
let watched: { docId: string; at: number } | null = null;

export const noteTyping = (): void => void (typedAt = Date.now());
export const noteScrolling = (): void => void (scrolledAt = Date.now());
export const isTyping = (): boolean => Date.now() - typedAt < BUSY_MS;

/** The agent in view is changing this document now. */
export const watchEdit = (docId: string): void => void (watched = { docId, at: Date.now() });

/** May the page go to the agent's change in this document by itself? */
export const mayGoToEdit = (docId: string): boolean =>
  watched?.docId === docId && Date.now() - watched.at < WATCH_MS && !isTyping() && Date.now() - scrolledAt >= BUSY_MS;

/** As when the page was loaded. For tests. */
export function resetAgentFollow(): void {
  typedAt = scrolledAt = -Infinity;
  watched = null;
}
