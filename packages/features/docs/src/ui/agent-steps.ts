import { CHAT_AGENT_NAMES, isChatAgent } from "@markbase/agent/core/agents";
import { TOOL_SERVER_NAME } from "marknet/prompts";
import { fileTitle } from "./first-document";

// What an agent did, in words a person reads: "Read Launch plan", not
// `Read(/Users/…/Launch plan.md)`. The agent panel shows a run of steps as one
// line ("Read 2 files, made 2 edits") that opens into these. Pure.

export type StepKind = "read" | "edit" | "write" | "search" | "web" | "command" | "agent" | "other";
export type StepState = "running" | "done" | "failed" | "stopped";

export interface AgentStep {
  name: string;
  input: Record<string, unknown>;
  state: StepState;
}

const KINDS: Record<string, StepKind> = {
  Read: "read",
  NotebookRead: "read",
  Edit: "edit",
  MultiEdit: "edit",
  NotebookEdit: "edit",
  Write: "write",
  Grep: "search",
  Glob: "search",
  LS: "search",
  WebSearch: "web",
  WebFetch: "web",
  Bash: "command",
  // Markbase's own tools, when the agent reaches the vault through them.
  docs_readDoc: "read",
  docs_readPage: "read",
  docs_editDoc: "edit",
  docs_createDoc: "write",
  docs_savePage: "write",
  docs_searchDocs: "search",
  docs_listDocs: "search",
  [`mcp__${TOOL_SERVER_NAME}__send`]: "agent",
  // The person's conversations with every agent on this computer.
  sessions_find: "search",
  sessions_read: "read",
};

/** The two halves of `mcp__server__tool`, or null for a tool of the agent's own. */
function mcpTool(name: string): { server: string; tool: string } | null {
  const [mcp, server, ...tool] = name.split("__");
  if (mcp !== "mcp" || !server || tool.length === 0) return null;
  return { server: server.replace(/^claude_ai_/, "").replace(/[_-]+/g, " "), tool: tool.join("__") };
}

export function stepKind(name: string): StepKind {
  return KINDS[name] ?? KINDS[mcpTool(name)?.tool ?? name] ?? "other";
}

function words(input: Record<string, unknown>, ...keys: string[]): string | null {
  for (const key of keys) {
    const value = input[key];
    if (typeof value === "string" && value.trim()) return value.replace(/\s+/g, " ").trim();
  }
  return null;
}

/** The file a step read or changed, which its line opens. */
export function stepFile({ name, input }: Pick<AgentStep, "name" | "input">): string | null {
  const kind = stepKind(name);
  return kind === "read" || kind === "edit" || kind === "write" ? words(input, "file_path", "notebook_path", "path") : null;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** A step as it happens, and once it has: what was done, and to what. */
function phrase(step: AgentStep): { doing: string; did: string; what: string } {
  const { name, input } = step;
  const file = stepFile(step);
  const what = file ? fileTitle(file) : words(input, "title");
  switch (stepKind(name)) {
    case "read":
      return { doing: "Reading", did: "Read", what: what ?? (name.endsWith("sessions_read") ? "an earlier conversation" : "a document") };
    case "edit":
      return { doing: "Editing", did: "Edited", what: what ?? "a document" };
    case "write":
      return { doing: "Writing", did: "Wrote", what: what ?? "a document" };
    case "search": {
      const query = words(input, "pattern", "query", "q");
      return query && query !== "*"
        ? { doing: "Looking for", did: "Looked for", what: `“${query}”` }
        : { doing: "Looking through", did: "Looked through", what: name.endsWith("sessions_find") ? "earlier conversations" : "the files" };
    }
    case "web": {
      const url = words(input, "url");
      if (url) return { doing: "Reading", did: "Read", what: hostOf(url) };
      const query = words(input, "query");
      return { doing: "Searching the web", did: "Searched the web", what: query ? `for “${query}”` : "" };
    }
    case "command": {
      const said = words(input, "description");
      return said ? { doing: "Running:", did: "Ran:", what: said } : { doing: "Running", did: "Ran", what: "a command" };
    }
    case "agent":
      return { doing: "Asking", did: "Asked", what: isChatAgent(input.to) ? CHAT_AGENT_NAMES[input.to] : "the other agent" };
    case "other": {
      if (name === "TodoWrite") return { doing: "Planning", did: "Planned", what: "the next steps" };
      if (name === "Task" || name === "Agent") return { doing: "Asking a helper:", did: "Asked a helper:", what: words(input, "description") ?? "a part of this" };
      return { doing: "Using", did: "Used", what: mcpTool(name)?.server ?? name };
    }
  }
}

/** One step's line, the thing it was done to apart so that it can be a link. */
export function stepLine(step: AgentStep): { verb: string; what: string; ending: string } {
  const { doing, did, what } = phrase(step);
  // Only what is done is said to be: an edit that failed changed nothing.
  if (step.state === "done") return { verb: did, what, ending: "" };
  return { verb: doing, what, ending: step.state === "failed" ? "· failed" : step.state === "stopped" ? "· stopped" : "" };
}

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** How many of each kind, in the order they are said. */
const TOTALS: [StepKind, (n: number) => string][] = [
  ["search", () => "searched the files"],
  ["web", (n) => `looked at the web ${n === 1 ? "once" : `${n} times`}`],
  ["read", (n) => `read ${count(n, "file", "files")}`],
  ["write", (n) => `wrote ${count(n, "file", "files")}`],
  ["edit", (n) => `made ${count(n, "edit", "edits")}`],
  ["command", (n) => `ran ${count(n, "command", "commands")}`],
  ["agent", (n) => `asked ${n === 1 ? "another agent" : `other agents ${n} times`}`],
  ["other", (n) => `took ${count(n, "other step", "other steps")}`],
];

/** A run of steps in one line: what is going on now, or what it came to. */
export function stepsLine(steps: readonly AgentStep[]): string {
  const now = steps.findLast((s) => s.state === "running");
  if (now) {
    const { verb, what } = stepLine(now);
    return `${verb} ${what}`.trim();
  }
  const done = steps.filter((s) => s.state === "done");
  const said = TOTALS.flatMap(([kind, total]) => {
    const these = done.filter((s) => stepKind(s.name) === kind);
    if (these.length === 0) return [];
    // The same file read twice is one file.
    const n = kind === "read" || kind === "write" ? new Set(these.map((s) => stepFile(s) ?? s)).size : these.length;
    return [total(n)];
  });
  const failed = steps.filter((s) => s.state === "failed").length;
  if (failed > 0) said.push(`${failed} failed`);
  const line = said.join(", ");
  if (!line) return steps.length > 0 ? "Stopped" : "Thought about it";
  return line[0].toUpperCase() + line.slice(1);
}
