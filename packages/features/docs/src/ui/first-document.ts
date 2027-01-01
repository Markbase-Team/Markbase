"use client";

import { useSyncExternalStore } from "react";
import type { StreamChunk } from "@markbase/agent";
import { FIRST_DOC_PATHS } from "@markbase/shared/docs";

// The first document an agent writes for a new account: from the ask on the
// first screen (first-ask.tsx) to the document open on the page.
//
// Three parts of the page share it: the first screen asks, the agent panel
// sends and hears the answer, and the canvas shows the text as it is written
// until the file is a document that can be opened. It lives here, outside them,
// so that the words arriving many times a second redraw only the canvas.

export type FirstDocumentStep = "reading" | "looking" | "searching" | "writing" | "saving";

export interface FirstDocument {
  vaultId: string;
  /** Who asked: what is written is their agent's. */
  owner: string;
  /** When, which tells one ask from the next. */
  askedAt: number;
  /** What they asked. */
  asked: string;
  /** What to send, until the agent panel has taken it. */
  prompt: string | null;
  /** Why there is no document: the canvas says so, with what they asked. */
  failed: string | null;
  step: FirstDocumentStep;
  /** The file being written, once its name is known. */
  path: string | null;
  /** Its text so far. */
  text: string;
  /** The call that writes it. */
  toolId: string | null;
  /** The document, once the file has become one and is open. */
  docId: string | null;
  /** The tab of the agent panel that took it. */
  tabId?: string;
  /** The agent has finished its answer. */
  answered: boolean;
}

/** Only markdown files become documents. */
const MARKDOWN = /\.md$/i;
const LOOKING: ReadonlySet<string> = new Set(["Read", "Glob", "Grep", "LS"]);
const SEARCHING: ReadonlySet<string> = new Set(["WebSearch", "WebFetch"]);
const EDITING: ReadonlySet<string> = new Set(["Edit", "MultiEdit"]);

const stringOf = (input: Extract<StreamChunk, { type: "tool_use" }>["input"], key: string): string | null => {
  const value = input[key];
  return typeof value === "string" ? value : null;
};

/** What one piece of the agent's answer says about the document. Pure. */
export function followDocument(doc: FirstDocument, chunk: StreamChunk): FirstDocument {
  // One document is followed: once it is written, the rest is the conversation's.
  if (doc.step === "saving") return doc;
  if (chunk.type === "tool_use") {
    const path = stringOf(chunk.input, "file_path");
    if (chunk.name === "Write") {
      if (path !== null && !MARKDOWN.test(path)) return doc;
      return { ...doc, step: "writing", toolId: chunk.id, path, text: stringOf(chunk.input, "content") ?? "" };
    }
    // A file they already had: it opens as it is, and the change shows in it.
    if (EDITING.has(chunk.name) && path !== null && MARKDOWN.test(path)) return { ...doc, step: "writing", toolId: chunk.id, path, text: "" };
    if (LOOKING.has(chunk.name)) return doc.step === "looking" ? doc : { ...doc, step: "looking" };
    if (SEARCHING.has(chunk.name)) return doc.step === "searching" ? doc : { ...doc, step: "searching" };
    return doc;
  }
  if (chunk.type === "tool_result" && chunk.id === doc.toolId) {
    return chunk.isError ? { ...doc, step: "reading", toolId: null, path: null, text: "" } : { ...doc, step: "saving" };
  }
  return doc;
}

/** What the agent is told with the first ask. The person's own words go after it. */
export const FIRST_DOCUMENT_BRIEF =
  "[First document] This is their first request, and they are watching the page. Do not ask questions first: make sensible assumptions and say in the document what you assumed. " +
  `The vault may hold ${FIRST_DOC_PATHS.map((p) => `\`${p}\``).join(" and ")}: they are examples Markbase made, not theirs, so take no facts from them. ` +
  "If the request is about other documents that are already here, work on those. Otherwise write ONE new markdown file, named after its subject in plain words (such as `Launch plan.md`), with a single Write call, opening with a `#` heading. " +
  "When it is saved, say in one or two sentences what you wrote.\n\n";

let state: FirstDocument | null = null;
const listeners = new Set<() => void>();

function set(next: FirstDocument | null): void {
  if (next === state) return;
  state = next;
  listeners.forEach((l) => l());
}

/** Asked for: the agent panel sends it. */
export function askForDocument(vaultId: string, prompt: string, owner: string): void {
  set({ vaultId, owner, askedAt: Date.now(), asked: prompt, prompt, failed: null, step: "reading", path: null, text: "", toolId: null, docId: null, answered: false });
}

/** The agent panel takes the ask, once. */
export function takeFirstAsk(vaultId: string, tabId: string): string | null {
  if (state?.vaultId !== vaultId || state.prompt === null) return null;
  const { prompt } = state;
  set({ ...state, prompt: null, tabId });
  return prompt;
}

/** A piece of the answer to it. */
export function firstDocumentChunk(chunk: StreamChunk): void {
  if (state && !state.answered) set(followDocument(state, chunk));
}

/** The answer is over. Nothing written: there is nothing to wait for, unless it `failed`, which they can try again. */
export function firstDocumentAnswered(failed: string | null = null): void {
  if (!state || state.answered) return;
  if (state.step === "saving") set({ ...state, answered: true });
  else set(failed === null ? null : { ...state, answered: true, failed, prompt: null });
}

/** Its document is on the page. */
export function firstDocumentOpened(docId: string): void {
  if (state) set({ ...state, docId });
}

/** They went elsewhere, or have gone on from it. */
export function dropFirstDocument(): void {
  set(null);
}

/** As it is now, for what is not a component. */
export const firstDocument = (): FirstDocument | null => state;

/** Call `changed` whenever any of it does. Returns the way to stop. */
export function onFirstDocument(changed: () => void): () => void {
  listeners.add(changed);
  return () => listeners.delete(changed);
}

/** Part of it, redrawing only when that part changes. `select` returns something compared by identity. */
export function useFirstDocument<T extends string | boolean | null | FirstDocument>(select: (doc: FirstDocument | null) => T): T {
  return useSyncExternalStore(
    onFirstDocument,
    () => select(state),
    () => select(null)
  );
}

/** The document a file on this machine became: the one whose path in the vault the file's path ends with. */
export function documentOfFile<T extends { path?: string | null }>(docs: readonly T[], file: string): T | null {
  const at = file.normalize("NFC");
  let best: T | null = null;
  for (const doc of docs) {
    const path = doc.path?.normalize("NFC");
    if (!path || (at !== path && !at.endsWith(`/${path}`))) continue;
    // `notes/Plan.md` rather than another folder's `Plan.md`.
    if (path.length > (best?.path?.length ?? 0)) best = doc;
  }
  return best;
}

/** The name a file gives its document. */
export function fileTitle(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1).replace(MARKDOWN, "");
}
