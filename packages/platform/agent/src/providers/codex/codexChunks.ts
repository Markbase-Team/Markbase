// What Codex says, as the chunks the panel draws. A step is named as Claude
// names it, so that the panel says "Read Launch plan" whoever read it.

import { list, obj, str, type Json } from "../../runtime/jsonRpc";
import type { StreamChunk } from "../../core/types/chat";

interface Step {
  id: string;
  name: string;
  input: Json;
}

/** The step in words the panel knows, one for each file changed. Empty for what is not a step. */
function stepsOf(item: Json): Step[] {
  const id = str(item.id);
  switch (item.type) {
    case "commandExecution": {
      const command = str(item.command);
      const actions = list(item.commandActions);
      // One command can do several things, and then it is only a command.
      const [action] = actions.length === 1 ? actions : [];
      if (action?.type === "read") return [{ id, name: "Read", input: { file_path: str(action.path), command } }];
      if (action?.type === "search") return [{ id, name: "Grep", input: { pattern: str(action.query), command } }];
      if (action?.type === "listFiles") return [{ id, name: "LS", input: { path: str(action.path), command } }];
      return [{ id, name: "Bash", input: { command } }];
    }
    case "fileChange":
      return list(item.changes).map((change, i) => {
        const kind = str(obj(change.kind).type);
        const path = str(change.path);
        const input = { file_path: path, diff: str(change.diff) };
        if (kind === "delete") return { id: `${id}:${i}`, name: "Bash", input: { description: `Delete ${path.split(/[\\/]/).pop()}`, file: path } };
        return { id: `${id}:${i}`, name: kind === "add" ? "Write" : "Edit", input };
      });
    case "mcpToolCall":
      return [{ id, name: `mcp__${str(item.server)}__${str(item.tool)}`, input: obj(item.arguments) }];
    case "webSearch":
      return [{ id, name: "WebSearch", input: { query: str(item.query) } }];
    case "imageView":
      return [{ id, name: "Read", input: { file_path: str(item.path) } }];
    case "collabAgentToolCall":
      return [{ id, name: "Task", input: { description: str(item.prompt) } }];
    default:
      return [];
  }
}

function resultOf(item: Json, step: Step): { content: string; isError: boolean } {
  const failed = item.status === "failed" || item.status === "declined";
  if (item.type === "commandExecution") {
    // A search that finds nothing ends with 1.
    const nothingFound = step.name === "Grep" && item.exitCode === 1;
    return { content: str(item.aggregatedOutput), isError: failed && !nothingFound };
  }
  if (item.type === "mcpToolCall") {
    const said = list(obj(item.result).content).map((c) => str(c.text)).filter(Boolean).join("\n");
    return { content: said || str(obj(item.error).message), isError: failed };
  }
  return { content: "", isError: failed };
}

const words = (v: unknown): string => (Array.isArray(v) ? v.filter((x) => typeof x === "string").join("\n\n") : "");

/** Reads the notifications of one conversation, in order. */
export class CodexChunks {
  /** Messages and thoughts whose words have come as they were written. */
  private readonly streamed = new Set<string>();
  private readonly shown = new Set<string>();
  /** The last thing said was words: the next message starts a paragraph of its own. */
  private lastText: string | null = null;

  read(method: string, params: Json): StreamChunk[] {
    switch (method) {
      case "item/agentMessage/delta":
        return this.words("text", str(params.itemId), str(params.delta));
      case "item/reasoning/summaryTextDelta":
        return this.words("thinking", `${str(params.itemId)}:${String(params.summaryIndex ?? 0)}`, str(params.delta), str(params.itemId));
      case "item/started":
        return this.started(obj(params.item));
      case "item/completed":
        return this.completed(obj(params.item));
      case "thread/tokenUsage/updated":
        return usageOf(obj(params.tokenUsage));
      default:
        return [];
    }
  }

  started(item: Json): StreamChunk[] {
    return stepsOf(item)
      .filter((step) => !this.shown.has(step.id))
      .map((step) => {
        this.shown.add(step.id);
        this.lastText = null;
        return { type: "tool_use", ...step };
      });
  }

  /** The whole of an item: what it left to say when it came in parts, all of it when read back. */
  completed(item: Json): StreamChunk[] {
    const id = str(item.id);
    if (item.type === "agentMessage") return this.streamed.has(id) ? [] : this.words("text", id, str(item.text));
    if (item.type === "reasoning") return this.streamed.has(id) ? [] : this.words("thinking", id, words(item.summary));
    if (item.type === "contextCompaction") return [{ type: "context_compacted" }];
    return [
      // Again even when begun: only now is it known what a search looked for.
      ...stepsOf(item).flatMap((step): StreamChunk[] => [
        { type: "tool_use", ...step },
        { type: "tool_result", id: step.id, ...resultOf(item, step) },
      ]),
    ];
  }

  private words(type: "text" | "thinking", part: string, content: string, item = part): StreamChunk[] {
    if (!content) return [];
    this.streamed.add(item);
    const apart = this.lastText !== null && this.lastText !== `${type}:${part}` && this.lastText.startsWith(type);
    this.lastText = `${type}:${part}`;
    return [{ type, content: apart ? `\n\n${content}` : content }];
  }
}

function usageOf(usage: Json): StreamChunk[] {
  const last = obj(usage.last);
  const window = Number(usage.modelContextWindow);
  const tokens = Number(last.totalTokens);
  if (!(window > 0) || !(tokens >= 0)) return [];
  return [
    {
      type: "usage",
      usage: {
        inputTokens: Number(last.inputTokens) || 0,
        contextWindow: window,
        contextTokens: tokens,
        percentage: Math.min(100, Math.round((tokens / window) * 100)),
      },
    },
  ];
}
