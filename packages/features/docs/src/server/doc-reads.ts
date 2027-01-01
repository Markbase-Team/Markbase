import type { Provider } from "@markbase/shared/agent-sessions";
import type { Caller } from "@markbase/shared/auth";
import type { AgentReadTally } from "@markbase/shared/docs";
import { HOOK_EVENT_ACTIONS, type HookEvent } from "@markbase/shared/analytics/hook-events";
import { supabase } from "@markbase/server/supabase";
import { recordUserAnalytics, summarizeDocReads } from "@markbase/server/analytics/user-analytics-store";
import { ownerDisplayName } from "./owner-name";

// Which agents read a document, from the one place a read is recorded:
// user_analytics_events.
//
// A read gets there two ways. An agent reading through the API is recorded as
// it reads, like every other call it makes. An agent reading the FILE, in a
// vault on someone's machine, is seen only by its hook; the sync daemon there
// reports what the hooks saw, one event each (POST /hook-events,
// `recordHookEvent`).
//
// What the Analytics panel shows is the tally worked out from those rows
// (`recordedDocReads`), in the shape the document's own tally has, so the two
// can be added together (analytics.ts says when the document's is still used).

/** The tool a hook's name stands for. A hook says "claude" and means Claude Code. */
export function hookProvider(agent: string): Provider {
  switch (agent.toLowerCase()) {
    case "claude":
    case "claude_code":
      return "claude_code";
    case "claude_desktop":
      return "claude_desktop";
    case "codex":
      return "codex";
    case "cursor":
      return "cursor";
    case "grok":
      return "grok";
    default:
      return "unknown";
  }
}

/** The name a tally gives a tool — the names agents' hooks use. */
function tallyAgent(provider: Provider, hookName: string | null): string {
  if (hookName) return hookName;
  return provider === "claude_code" ? "claude" : provider;
}

/**
 * Record one thing an agent's hook saw, under the account of the daemon that
 * reported it. Whether that account may report it for this document is the
 * handler's to have checked. True when it was written.
 */
export async function recordHookEvent(caller: Caller, event: HookEvent): Promise<boolean> {
  return recordUserAnalytics({
    ownerId: caller.ownerId,
    // The daemon's key, not the agent's: an agent working on a file has none.
    actor: {
      kind: "agent",
      keyId: caller.via === "api_key" ? caller.key.id : null,
      provider: hookProvider(event.agent),
      client: event.agent,
    },
    channel: "hook",
    action: HOOK_EVENT_ACTIONS[event.kind],
    docId: event.docId,
    outcome: "success",
    at: new Date(event.at).toISOString(),
  });
}

/**
 * The document's read tally, from the record. Empty when the record cannot be
 * read: the panel then shows what the document itself holds, which is better
 * than no panel.
 */
export async function recordedDocReads(docId: string): Promise<AgentReadTally[]> {
  try {
    const summaries = await summarizeDocReads(docId);
    return await Promise.all(
      summaries.map(async (summary) => ({
        agent: tallyAgent(summary.provider, summary.client),
        owner: await ownerDisplayName(summary.ownerId),
        count: summary.count,
        lastAt: Date.parse(summary.lastAt),
      }))
    );
  } catch (err) {
    console.warn(`[doc-reads] ${docId}: ${err instanceof Error ? err.message : String(err)}`);
    return [];
  }
}

/** The calls that show their caller a document's whole text. */
const SHOWN_BY = ["docs_readDoc", "docs_createDoc"];

/**
 * When the connection `keyId` last asked for the document's text (ms), or null
 * when it never did or the record cannot be read: an edit is then made as if
 * nothing were known. The time is when the call began, since what was saved
 * while it was being answered may not be in what it was told.
 */
export async function lastReadBy(docId: string, keyId: string): Promise<number | null> {
  try {
    const { data, error } = await supabase
      .from("user_analytics_events")
      .select("created_at, duration_ms")
      .eq("doc_id", docId)
      .eq("key_id", keyId)
      .eq("outcome", "success")
      .in("action", SHOWN_BY)
      .order("id", { ascending: false })
      .limit(1);
    if (error) throw new Error(error.message);
    const row = data?.[0];
    return row ? Date.parse(row.created_at as string) - ((row.duration_ms as number | null) ?? 0) : null;
  } catch (err) {
    console.warn(`[doc-reads] ${docId}: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

/** Documents asked about at a time: their ids are in the address of the request. */
const ASKED = 100;
/** Rows the database gives at a time. */
const ROWS = 1000;

/**
 * On how many days since then agents opened each of these documents, for the
 * ones they did. Days and not times: an agent at work on a document reads it
 * again and again. A key that names no tool is the app reading for its own
 * window, and does not count, as in the panel.
 */
export async function daysOpened(docIds: readonly string[], since: Date): Promise<Map<string, number>> {
  const days = new Map<string, Set<string>>();
  for (let i = 0; i < docIds.length; i += ASKED) {
    for (let from = 0; ; from += ROWS) {
      const { data, error } = await supabase
        .from("user_analytics_events")
        .select("doc_id, created_at")
        .in("doc_id", docIds.slice(i, i + ASKED))
        .eq("actor_kind", "agent")
        .eq("outcome", "success")
        .or("action.eq.hook.read,and(action.eq.docs_readDoc,or(provider.is.null,provider.neq.unknown))")
        .gte("created_at", since.toISOString())
        .order("id")
        .range(from, from + ROWS - 1);
      if (error) throw error;
      for (const { doc_id, created_at } of data as { doc_id: string; created_at: string }[]) days.set(doc_id, (days.get(doc_id) ?? new Set()).add(created_at.slice(0, 10)));
      if (data.length < ROWS) break;
    }
  }
  return new Map([...days].map(([id, on]) => [id, on.size]));
}
