"use client";

import { useSyncExternalStore } from "react";
import { isChatAgent, type ChatAgent } from "@markbase/agent/core/agents";
import { isJsonObject } from "@markbase/shared/json";
import { clearCurrentSession, getCurrentSession } from "./agent-session-store";
import { readLocal, readLocalJson, writeLocal, writeLocalJson } from "./local-store";
import type { AgentPort } from "./ports";

// The tabs of the agent panel: each is a conversation of its own, with Claude,
// Codex or Grok, and they work at the same time. Kept per vault and outside the
// panel, which comes and goes as the side panel shows something else. What was
// said in a tab is its session's (agent-session-store.ts), under the tab's id.

export interface AgentTab {
  id: string;
  agent: ChatAgent;
  /** The model chosen for it (agent-models.tsx); null is the agent's standard one. */
  model: string | null;
  /** What was first asked in it; null before anything is said. */
  title: string | null;
  running: boolean;
}

export interface AgentTabs {
  tabs: readonly AgentTab[];
  /** The id of the one shown. */
  active: string;
}

/** The agent chosen last, which a vault's first tab opens with. */
const KEY = "markbase:chat-agent";
/** The model chosen last with each agent, which its next tab opens with. */
const MODELS_KEY = "markbase:chat-models";
const NO_TABS: AgentTabs = { tabs: [], active: "" };
const byVault = new Map<string, AgentTabs>();
const listeners = new Set<() => void>();
let seq = 0;

function keptModels(): Record<string, string> {
  const kept = readLocalJson(MODELS_KEY);
  return isJsonObject(kept) ? Object.fromEntries(Object.entries(kept).filter((e): e is [string, string] => typeof e[1] === "string")) : {};
}

const keptModel = (agent: ChatAgent): string | null => keptModels()[agent] ?? null;

const tabOf = (id: string, agent: ChatAgent): AgentTab => ({ id, agent, model: keptModel(agent), title: null, running: false });

/** A vault always has one tab. The first goes by the vault's own id. */
function tabsOf(vaultId: string): AgentTabs {
  const held = byVault.get(vaultId);
  if (held) return held;
  const kept = readLocal(KEY);
  const first = { tabs: [tabOf(vaultId, isChatAgent(kept) ? kept : "claude")], active: vaultId };
  byVault.set(vaultId, first);
  return first;
}

function set(vaultId: string, next: AgentTabs): void {
  byVault.set(vaultId, next);
  for (const heard of listeners) heard();
}

function subscribe(heard: () => void): () => void {
  listeners.add(heard);
  return () => void listeners.delete(heard);
}

function change(vaultId: string, id: string, part: Partial<Omit<AgentTab, "id">>): void {
  const { tabs, active } = tabsOf(vaultId);
  set(vaultId, { tabs: tabs.map((t) => (t.id === id ? { ...t, ...part } : t)), active });
}

/** Another tab, beside the others and shown. */
export function openAgentTab(vaultId: string, agent: ChatAgent): void {
  writeLocal(KEY, agent);
  const { tabs } = tabsOf(vaultId);
  const tab = tabOf(`${vaultId}:${++seq}`, agent);
  set(vaultId, { tabs: [...tabs, tab], active: tab.id });
}

export function selectAgentTab(vaultId: string, id: string): void {
  set(vaultId, { ...tabsOf(vaultId), active: id });
}

/**
 * An agent was asked for by name: show its tab, or open one. When its tab is
 * what they are `looking` at, they want another.
 */
export function goToAgent(vaultId: string, agent: ChatAgent, looking: boolean): void {
  writeLocal(KEY, agent);
  const { tabs, active } = tabsOf(vaultId);
  const shown = tabs.find((t) => t.id === active);
  const there = shown?.agent === agent ? shown : tabs.findLast((t) => t.agent === agent);
  if (!there || (looking && there === shown)) openAgentTab(vaultId, agent);
  else selectAgentTab(vaultId, there.id);
}

/** Close one; the last one stays. What it has answered is in the history. */
export function closeAgentTab(vaultId: string, id: string): void {
  const { tabs, active } = tabsOf(vaultId);
  const at = tabs.findIndex((t) => t.id === id);
  if (at === -1 || tabs.length === 1) return;
  const left = tabs.filter((t) => t.id !== id);
  set(vaultId, { tabs: left, active: active === id ? left[Math.min(at, left.length - 1)].id : active });
  clearCurrentSession(id);
}

/** A past conversation opened in this tab was with this agent. */
export function setTabAgent(vaultId: string, id: string, agent: ChatAgent): void {
  writeLocal(KEY, agent);
  if (tabsOf(vaultId).tabs.find((t) => t.id === id)?.agent === agent) return;
  change(vaultId, id, { agent, model: keptModel(agent) });
}

/** The model this tab's next message goes to, and the one its agent's next tab opens with. */
export function setTabModel(vaultId: string, id: string, model: string | null): void {
  const tab = tabsOf(vaultId).tabs.find((t) => t.id === id);
  if (!tab) return;
  const { [tab.agent]: _, ...others } = keptModels();
  writeLocalJson(MODELS_KEY, model === null ? others : { ...others, [tab.agent]: model });
  change(vaultId, id, { model });
}

/** What its conversation is about, and whether it is at work. */
export function noteAgentTab(vaultId: string, id: string, note: Pick<AgentTab, "title" | "running">): void {
  const tab = tabsOf(vaultId).tabs.find((t) => t.id === id);
  if (!tab || (tab.title === note.title && tab.running === note.running)) return;
  change(vaultId, id, note);
}

/** The tab that has this conversation open, if one does. */
export function tabWithSession(vaultId: string, providerSessionId: string): AgentTab | undefined {
  return tabsOf(vaultId).tabs.find((t) => getCurrentSession(t.id)?.providerSessionId === providerSessionId);
}

export function useAgentTabs(vaultId: string): AgentTabs {
  return useSyncExternalStore(subscribe, () => tabsOf(vaultId), () => NO_TABS);
}

/** Who a tab's conversation is with. Always Claude where the host runs no other. */
export function useTabAgent(port: AgentPort | null, vaultId: string, id: string): ChatAgent {
  const agent = useSyncExternalStore(subscribe, () => tabsOf(vaultId).tabs.find((t) => t.id === id)?.agent ?? "claude", () => "claude" as const);
  return port?.installed ? agent : "claude";
}

/** The model chosen for a tab; null is its agent's standard one. */
export function useTabModel(vaultId: string, id: string): string | null {
  return useSyncExternalStore(subscribe, () => tabsOf(vaultId).tabs.find((t) => t.id === id)?.model ?? null, () => null);
}

/** Forget every tab, for a test that starts afresh. */
export function resetAgentTabs(): void {
  byVault.clear();
}
