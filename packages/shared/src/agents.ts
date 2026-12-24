// Every agent Markbase knows, defined once: what it is called, and what
// Markbase can do with it. A list of agents anywhere else is made from this
// one. How an agent's program is started lives with the code that runs on the
// person's computer (@markbase/local/agents), one file for each agent.

import type { Json } from "./json";

/** The agents Markbase can be added to. */
export const AGENT_IDS = ["claude", "chatgpt", "claude-code", "codex", "cursor", "vscode"] as const;

/** An agent Markbase can be added to. */
export type AgentId = (typeof AGENT_IDS)[number];

/** True for one of AGENT_IDS, as a path segment or a query value carries it. */
export function isAgentId(v: string | null | undefined): v is AgentId {
  return (AGENT_IDS as readonly string[]).includes(v ?? "");
}

/**
 * The agents Markbase can ask a question on the person's computer, and get
 * JSON back. A dream runs on one. An agent belongs here only when it can be
 * started without the person's hooks, MCP servers and tools, and without
 * keeping the question. Cursor's command line can't (tried with 2026.12.02):
 * it runs all of them, and keeps every chat in ~/.cursor.
 */
export const LOCAL_AGENT_IDS = ["claude-code", "codex"] as const satisfies readonly AgentId[];
export type LocalAgentId = (typeof LOCAL_AGENT_IDS)[number];

export function isLocalAgentId(v: string | null | undefined): v is LocalAgentId {
  return (LOCAL_AGENT_IDS as readonly string[]).includes(v ?? "");
}

/** What each agent is called. */
export const AGENT_NAMES: { readonly [id in AgentId]: string } = {
  claude: "Claude",
  chatgpt: "ChatGPT",
  "claude-code": "Claude Code",
  codex: "Codex",
  cursor: "Cursor",
  vscode: "VS Code",
};

/** What signs each one in with the person's plan, on their computer. A computer only says that it is needed: a command shown to a person is never one that was sent. */
export const SIGN_IN_COMMANDS: { readonly [id in LocalAgentId]: string } = {
  "claude-code": "claude auth login",
  codex: "codex login",
};

/** One agent on a computer, as that computer reports it. */
export interface LocalAgent {
  agent: LocalAgentId;
  version: string | null;
  /** Why it cannot be used, in a few words for a person. Null when it can. */
  problem: string | null;
  /** The problem is gone once the person signs it in (SIGN_IN_COMMANDS). */
  signIn?: true;
}

/** What is wrong with an agent, with what to do about it. */
export function agentProblem({ agent, problem, signIn }: Pick<LocalAgent, "agent" | "problem" | "signIn">): string | null {
  return problem && signIn ? `${problem}. Run ${SIGN_IN_COMMANDS[agent]}` : problem;
}

/** A computer that last said what it has longer ago than this is taken to be off: it says so every ten minutes. */
export const COMPUTER_ON_MS = 15 * 60_000;

/** One question for an agent: text in, JSON out. */
export interface AgentQuestion {
  system: string;
  prompt: string;
  /** JSON Schema the answer follows. */
  schema: { [key: string]: Json };
  /** How much thought it is worth. */
  effort: "low" | "high";
}

/** Where a computer asks for a dream's work, and sends its answers back. */
export const DREAM_WORK_PATH = "/api/v1/dreams/work";

/** What a computer sends when it asks for work. */
export interface DreamWorkAsk {
  /** Every agent found on it. */
  agents: LocalAgent[];
  /** They were looked for since the last ask, so the server writes them down. */
  fresh: boolean;
  /** The questions it is still answering. */
  holding: { id: string; vault: string }[];
  /** How many more it can take. */
  take: number;
}

export interface DreamQuestion extends AgentQuestion {
  id: string;
  vault: string;
  agent: LocalAgentId;
}

export interface DreamWork {
  /** False: this instance has no dream, so there is no use in asking soon. */
  available: boolean;
  /** Is a dream going that an agent on this computer does the work of? */
  active: boolean;
  questions: DreamQuestion[];
}

/** An answer, or why there is none. `stop`: the agent cannot answer the rest of the dream's questions either. */
export type DreamReply = { answer: Json } | { error: string; stop: boolean };

/** A reply as a computer sends it. */
export type DreamAnswer = { vault: string } & DreamReply;
