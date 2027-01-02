import type { AgentEntry, AgentTask, Caller as NetworkCaller, Organization, Storage, TaskQuery, TaskState } from "marknet";
import type { Caller } from "@markbase/shared/auth";
import { providerFromClient, type Provider } from "@markbase/shared/agent-sessions";
import { GROK_BOT } from "@markbase/shared/grok-bot";
import { isDesktopKey } from "@markbase/server/api-keys";
import { flagsFor } from "@markbase/server/flags";
import { supabase } from "@markbase/server/supabase";
import { atLeast } from "./auth";
import { isUuid } from "./dream-source";

// What Markbase brings to Marknet: who is calling, which agents belong together,
// and where tasks are kept. An organization is an account today, and its agents
// are its Claude, its Codex, its Grok and, once it is connected, its Grok Bot
// (./agent-hooks.ts).

const AGENTS: AgentEntry[] = [
  { id: "claude", name: "Claude", description: "Claude Code, on their Mac" },
  { id: "codex", name: "Codex", description: "OpenAI's Codex, on their Mac" },
  { id: "grok", name: "Grok", description: "xAI's Grok Build, on their Mac" },
];

const GROK_BOT_ENTRY: AgentEntry = {
  ...GROK_BOT,
  description: "xAI's Grok Bot, which runs elsewhere, in the cloud, with the Mac closed too. It cannot open files on the Mac: link Markbase documents and pages by their full address, or put what it needs in the message",
};

/** Grok Bot's webhook, without its key. */
export async function grokBotHook(ownerId: string): Promise<{ connection_id: string | null; created_at: string } | null> {
  const { data, error } = await supabase.schema("docs").from("agent_hooks").select("connection_id, created_at").eq("owner_id", ownerId).eq("agent", GROK_BOT.id).maybeSingle<{ connection_id: string | null; created_at: string }>();
  if (error) throw error;
  return data;
}
/** The connection Grok Bot uses Markbase with: null while that is not known, undefined when Grok Bot is not connected. */
export const grokBotConnection = async (ownerId: string): Promise<string | null | undefined> => (await grokBotHook(ownerId))?.connection_id;
/** Whether agents can send Grok Bot tasks: Markbase has its webhook. */
export const hasGrokBot = async (ownerId: string): Promise<boolean> => (await grokBotConnection(ownerId)) !== undefined;

export const accountAgents: Organization = { agents: async (org) => ((await hasGrokBot(org)) ? [...AGENTS, GROK_BOT_ENTRY] : AGENTS) };

/** An agent is its tool and its account, not one of the keys it may hold. */
const AGENT_OF: Partial<Record<Provider, string>> = { claude_code: "claude", claude_desktop: "claude", codex: "codex", grok: "grok" };

/**
 * Who this is on the network; null for whoever has no business there. The
 * person, and the Mac app, which runs their agents, call as the account. An
 * agent's key calls as that agent, when it was given enough access to change a
 * document: a task can make another agent do so. `client` is the program that
 * calls by way of our MCP server: agents on one computer can share a key.
 */
export async function networkCaller(caller: Caller | null, client?: string | null): Promise<NetworkCaller | null> {
  if (!caller || !(await flagsFor(caller.ownerId)).includes("marknet")) return null;
  const org = caller.ownerId;
  if (caller.via === "session") return { org, agent: null };
  const named = AGENT_OF[client ? providerFromClient(client) : "unknown"] ?? AGENT_OF[caller.key.provider];
  // Grok Bot's connection may call itself Grok, or nothing we know.
  const agent = (named === undefined || named === "grok") && (await grokBotConnection(org)) === caller.key.id ? GROK_BOT.id : named;
  if (agent) return atLeast(caller.key.capability ?? "owner", "editor") ? { org, agent } : null;
  return (await isDesktopKey(caller.key.id)) ? { org, agent: null } : null;
}

const table = () => supabase.schema("docs").from("agent_tasks");
const UNIQUE_VIOLATION = "23505";

/** A task's row: what it is found by, and the whole of it. */
const rowOf = (task: AgentTask) => ({
  version: task.version,
  state: task.status.state,
  sender: task.from,
  receiver: task.to,
  context_id: task.contextId,
  connector: task.returnTo?.connector ?? null,
  told: task.told,
  task,
  created_at: task.createdAt,
  updated_at: task.updatedAt,
});

export const taskTable: Storage = {
  async get(org, id) {
    if (!isUuid(id)) return null;
    const { data, error } = await table().select("task").eq("owner_id", org).eq("id", id).maybeSingle<{ task: AgentTask }>();
    if (error) throw error;
    return data?.task ?? null;
  },
  async list({ org, to, from, with: either, states, untoldTo, contextId, limit, order }: TaskQuery) {
    let q = table().select("task").eq("owner_id", org);
    if (to) q = q.eq("receiver", to);
    if (from) q = q.eq("sender", from);
    // One of AGENTS, which the router has checked: nothing a caller wrote goes into this filter.
    if (either) q = q.or(`sender.eq.${either},receiver.eq.${either}`);
    if (states) q = q.in("state", states);
    if (untoldTo) q = q.eq("connector", untoldTo).eq("told", false);
    if (contextId) q = q.eq("context_id", contextId);
    const sorted = order === "first" ? q.order("created_at") : q.order("updated_at", { ascending: false });
    const { data, error } = await sorted.order("id").limit(limit).returns<{ task: AgentTask }[]>();
    if (error) throw error;
    return (data ?? []).map((row) => row.task);
  },
  async save(task, was) {
    if (was === null) {
      const { error } = await table().insert({ id: task.id, owner_id: task.org, ...rowOf(task) });
      if (error && error.code !== UNIQUE_VIOLATION) throw error;
      return !error;
    }
    const { data, error } = await table().update(rowOf(task)).eq("id", task.id).eq("owner_id", task.org).eq("version", was).select("id");
    if (error) throw error;
    return (data ?? []).length === 1;
  },
};

/** The tasks for an agent, of every account, that have stood this way since before `before`. The oldest first. */
export async function tasksWaiting(receiver: string, state: TaskState, before: Date, limit: number): Promise<AgentTask[]> {
  const { data, error } = await table().select("task").eq("receiver", receiver).eq("state", state).lt("updated_at", before.toISOString()).order("updated_at").limit(limit).returns<{ task: AgentTask }[]>();
  if (error) throw error;
  return (data ?? []).map((row) => row.task);
}
