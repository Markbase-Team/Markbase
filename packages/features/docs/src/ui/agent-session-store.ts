"use client";

import type { ChatAgent, ChatTurn } from "@markbase/agent";

/**
 * The conversation in each tab of the agent panel (agent-tabs.ts), by the tab's
 * id — held above the chat docks so it survives them.
 *
 * The panel goes away each time the side panel shows something else, and its
 * docks with it. A conversation kept inside a dock evaporated then: coming back
 * started a fresh session, and My Vault accumulated five separate chats about
 * one file. So a tab keeps its conversation, which travels with you across the
 * documents of the vault (the agent's cwd) until you deliberately start a new one.
 */
export interface CurrentSession {
  /** Our record id in the `.chat/` index. */
  recordId: string;
  /** Whose conversation it is; Claude's when it does not say. */
  agent?: ChatAgent;
  /** The agent's own session id — the resume handle and transcript filename. */
  providerSessionId: string;
  createdAt: string;
  /** First user message: the record's title and preview. */
  firstPrompt: string;
}

const current = new Map<string, CurrentSession>();
const listeners = new Set<() => void>();

function announce(): void {
  for (const listener of listeners) listener();
}

export function getCurrentSession(tabId: string): CurrentSession | null {
  return current.get(tabId) ?? null;
}

export function setCurrentSession(tabId: string, session: CurrentSession): void {
  const held = current.get(tabId);
  if (
    held &&
    held.recordId === session.recordId &&
    held.providerSessionId === session.providerSessionId
  ) {
    // Same conversation, later turn. Storing it again would tell its dock to
    // reload a transcript it already has.
    current.set(tabId, session);
    return;
  }
  current.set(tabId, session);
  announce();
}

/** Deliberately start over — the New chat button, and only that. */
export function clearCurrentSession(tabId: string): void {
  if (!current.delete(tabId)) return;
  announce();
}

export function subscribeCurrentSession(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Transcripts, deduped by session id: a tab whose panel comes and goes does not
 * fetch its own over IPC each time.
 */
const transcripts = new Map<string, Promise<ChatTurn[] | null>>();

export function loadTranscript(
  vaultId: string,
  providerSessionId: string,
  fetchTurns: (vaultId: string, sessionId: string) => Promise<ChatTurn[] | null>
): Promise<ChatTurn[] | null> {
  const key = `${vaultId}:${providerSessionId}`;
  let pending = transcripts.get(key);
  if (!pending) {
    // Not cached on rejection: a transcript that failed to load should be
    // retried, not remembered as missing for the rest of the app's life.
    pending = fetchTurns(vaultId, providerSessionId).catch(() => null);
    transcripts.set(key, pending);
  }
  return pending;
}

/** Forget a cached transcript — it has grown since we read it. */
export function invalidateTranscript(vaultId: string, providerSessionId: string): void {
  transcripts.delete(`${vaultId}:${providerSessionId}`);
}
