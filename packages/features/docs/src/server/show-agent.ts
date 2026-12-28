import { DRAFT_LIMIT, QUOTE_LIMIT, versionCreditText, type AgentActivity } from "@markbase/shared/docs";
import { atLeast, type Actor, type Capability } from "./auth";
import { broadcastActivity } from "./crdt-store";
import { versionCredit } from "./doc-crdt";

/**
 * Show whoever has the document open what this agent is doing in it. Only an
 * agent that can edit is shown: its name is on the page's history as soon as
 * it writes, and who merely reads a document is not everyone's to know. For a
 * person, and for an agent that cannot edit, it does nothing. Never rejects.
 */
export async function showAgent(
  docId: string,
  by: { actor: Actor; capability: Capability },
  doing: AgentActivity["doing"],
  at: { quote?: string; draft?: string } = {}
): Promise<void> {
  if (by.actor.kind !== "agent" || !atLeast(by.capability, "editor")) return;
  const who = versionCreditText(versionCredit(by.actor));
  if (who) await showAtWork(docId, who, doing, at);
}

/** Show `who`, by the name its edits carry, at work in a document. Never rejects. */
export async function showAtWork(
  docId: string,
  who: string,
  doing: AgentActivity["doing"],
  at: { quote?: string; draft?: string } = {}
): Promise<void> {
  try {
    await broadcastActivity(docId, {
      who,
      doing,
      ...(at.quote && { quote: at.quote.slice(0, QUOTE_LIMIT) }),
      ...(at.draft && { draft: at.draft.slice(0, DRAFT_LIMIT) }),
    });
  } catch (e) {
    // Not being seen is no reason for its read or its edit to fail.
    console.warn(`[agents] ${docId}: ${e instanceof Error ? e.message : String(e)}`);
  }
}
