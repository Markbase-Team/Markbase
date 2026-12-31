import { agentLabel } from "@markbase/shared/attribution";
import { checkpoint, createDoc, setMarkdown, type AgentActivity } from "@markbase/shared/docs";
import type * as Y from "yjs";
import type { DocSession } from "./doc-crdt-pool";
import { firstDocument, onFirstDocument, type FirstDocument } from "./first-document";
import { localDocId } from "./local-file-crdt";

// The first document while its agent is still writing it, as an open document
// like any other: the same view shows it, with the agent's cursor and ink, and
// nothing in it is made for this. Its text comes from the agent's answer
// instead of a server or a file, so it is one of the local ids, for which
// nobody is asked anything, and it is saved nowhere: the file the agent writes
// is the document.

const DRAFT = localDocId("draft:");

export const draftDocId = (doc: FirstDocument): string => DRAFT + doc.askedAt;
export const isDraftDocId = (docId: string): boolean => docId.startsWith(DRAFT);

/** Words arrive many times a second, each an edit to draw: a few at a time read the same. */
const TAKE_MS = 200;
/** What an agent is said to be doing is forgotten after a few seconds, so it is said again. */
const SAY_MS = 2_000;

/** The agent as its edits are credited everywhere: "Jessie's Claude". */
const writerOf = (doc: FirstDocument): string => agentLabel(doc.owner, "claude_code");

const doing = (doc: FirstDocument): AgentActivity["doing"] => (doc.step === "saving" ? "here" : doc.step === "writing" ? "writing" : "reading");

/** The text so far, and all that comes, as the agent's edits. */
export function openDraft(docId: string): { doc: Y.Doc; session: DocSession } {
  const doc = createDoc();
  checkpoint(doc);
  let shown = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const take = (): void => {
    timer = undefined;
    const draft = firstDocument();
    if (!draft || draftDocId(draft) !== docId || draft.text === shown) return;
    shown = draft.text;
    // As an edit from elsewhere arrives: the editor draws whose it is.
    doc.transact(() => {
      setMarkdown(doc, shown, "remote");
      checkpoint(doc, { agents: [writerOf(draft)] });
    }, "remote");
  };
  take();
  const stop = onFirstDocument(() => {
    timer ??= setTimeout(take, TAKE_MS);
  });
  return {
    doc,
    session: {
      flush: () => {},
      catchUp: () => Promise.resolve(true),
      close: () => {
        stop();
        clearTimeout(timer);
      },
    },
  };
}

/** What the agent is doing, for the bar above the document and its cursor. */
export function onDraftActivity(docId: string, heard: (activity: AgentActivity) => void): () => void {
  const say = (): void => {
    const draft = firstDocument();
    if (draft && draftDocId(draft) === docId) heard({ who: writerOf(draft), doing: doing(draft) });
  };
  say();
  let said = firstDocument()?.step;
  const stop = onFirstDocument(() => {
    const step = firstDocument()?.step;
    if (step === said) return;
    said = step;
    say();
  });
  const again = setInterval(say, SAY_MS);
  return () => {
    stop();
    clearInterval(again);
  };
}
