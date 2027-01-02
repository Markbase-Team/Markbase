import { callerFromHeaders } from "@markbase/shared/auth";
import type { EndpointCall } from "@markbase/shared/endpoint";
import type { NudgeKind } from "@markbase/shared/sync-nudges";
import { sendNudges } from "@markbase/server/nudges";
import { getDocument } from "./documents";
import { listMembers } from "./members";
import { Shared } from "./in-turn";
import { listVaultPeople } from "./vault-team";

// Which accounts' syncs to nudge after a write, and with what kind of change.
// Called for every endpoint call the server answers (the web app observes
// them all), so a write endpoint added tomorrow nudges with nothing to
// remember — the same way it becomes an MCP tool.
//
// Who: the account that made the change (its other machines keep the same
// vaults), and for a write to one document, everyone who has that document:
// its owner and its members. What: "content" for a change to a document's
// text, which the change feed reports; "structure" for the rest, which a
// sync's reconcile pass picks up.

/** Writes to a document's text. */
const CONTENT_WRITES: ReadonlySet<string> = new Set([
  "docs_writeCrdt",
  "docs_editDoc",
  "docs_restoreDoc",
  "docs_saveFile",
  "docs_acceptRevisions",
  "docs_rejectRevisions",
  "docs_setTracking",
  "docs_setProperty",
]);

/** Writes that may change both: a rename can rewrite the heading, a saved view is made or written again. */
const BOTH_WRITES: ReadonlySet<string> = new Set(["docs_renameDoc", "docs_saveView", "docs_updateWhere"]);

/**
 * Writes that change nothing a sync keeps: a comment, a share link, a
 * published copy, an agent's hook being reported. Nudging for these would
 * only make syncs ask for nothing.
 */
const NOT_KEPT: ReadonlySet<string> = new Set([
  "docs_addComment",
  "docs_resolveComment",
  "docs_createLink",
  "docs_deleteLink",
  "docs_publish",
  "docs_unpublish",
  "docs_reportVaultHookEvents",
  // The text it changes is often another document's, so settling nudges for itself (nudgeDocText).
  "docs_settleConflict",
  "docs_startDream",
  // What the hosted agent does to a document nudges for itself (hosted-tools.ts).
  "docs_askClaude",
  "docs_stopClaude",
  "docs_claudeTool",
  "docs_showWork",
  // The bots' small moves on one public page; a sync that keeps a copy of it finds them on its poll.
  "docs_watchTurfWar",
]);

/** The nudges a call calls for: none when it changed nothing a sync keeps. */
export function nudgeKindsFor(call: Pick<EndpointCall, "def" | "status">): NudgeKind[] {
  const { def, status } = call;
  if (def.scope !== "write" || status < 200 || status >= 300) return [];
  if (NOT_KEPT.has(def.id)) return [];
  if (BOTH_WRITES.has(def.id)) return ["content", "structure"];
  return [CONTENT_WRITES.has(def.id) ? "content" : "structure"];
}

/**
 * Everyone who has a document: its owner, its members, and in a team's vault
 * the team, who may just have lost it to its author's Private folder. Empty
 * when it is gone.
 */
async function docAccounts(docId: string): Promise<string[]> {
  const [doc, members] = await Promise.all([getDocument(docId), listMembers(docId)]);
  const team = doc?.vault_id ? await listVaultPeople(doc.vault_id) : [];
  return [...new Set([...(doc ? [doc.owner_id] : []), ...members.map((m) => m.user_id), ...team])];
}

/**
 * Nudge everyone who has a document that its text changed, for a change that
 * is not the write of a call about that document: the dream's correction, a
 * conflict settled from the other side. `writer` is the account that changed
 * it, when it may not be one of them. Never throws.
 */
export function nudgeDocText(docId: string, writer?: string): Promise<void> {
  const writers = textWriters.get(docId) ?? new Set();
  textWriters.set(docId, writers);
  if (writer) writers.add(writer);
  return textNudges.run(docId, async () => {
    const wrote = [...(textWriters.get(docId) ?? [])];
    textWriters.delete(docId);
    try {
      await sendNudges([...wrote, ...(await docAccounts(docId))], "content");
    } catch (err) {
      console.warn(`[nudges] ${docId}: ${err instanceof Error ? err.message : String(err)}`);
    }
  });
}

/** A nudge says only that the text changed, so the edits made while one goes out share the next. */
const textNudges = new Shared();
/** Who made the edits the next nudge of a document is for. */
const textWriters = new Map<string, Set<string>>();

/**
 * Nudge the syncs a call's write concerns. Never throws; a nudge that does not
 * go out waits for the safety poll.
 */
export async function nudgeAfterWrite(call: EndpointCall): Promise<void> {
  const kinds = nudgeKindsFor(call);
  if (kinds.length === 0) return;
  const caller = callerFromHeaders(call.req.headers);
  if (!caller) return;
  try {
    const onDoc = call.def.path.startsWith("/docs/:id") ? call.params.id : undefined;
    if (onDoc && kinds.length === 1 && kinds[0] === "content") return await nudgeDocText(onDoc, caller.ownerId);
    const accounts = onDoc ? [caller.ownerId, ...(await docAccounts(onDoc))] : [caller.ownerId];
    for (const kind of kinds) await sendNudges(accounts, kind);
  } catch (err) {
    console.warn(`[nudges] ${call.def.id}: ${err instanceof Error ? err.message : String(err)}`);
  }
}
