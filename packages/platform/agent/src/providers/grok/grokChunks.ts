// What Grok says (the Agent Client Protocol's session updates), as the chunks
// the panel draws, with its steps named as Claude names them.

import type { StreamChunk } from "../../core/types/chat";
import { list, obj, str, type Json } from "../../runtime/jsonRpc";

/** `server__tool`, as it names the tool of a server; Claude says `mcp__server__tool`. */
const mcpName = (name: string): string => (name.includes("__") && !name.startsWith("mcp__") ? `mcp__${name}` : name);

/** A tool of Grok's, by the name it gives it. */
function stepOf(tool: string, raw: Json, seen: string): { name: string; input: Json } {
  const path = str(raw.file_path) || str(raw.target_file) || seen;
  switch (tool) {
    case "read_file":
      return { name: "Read", input: { file_path: path } };
    case "search_replace":
      return { name: "Edit", input: { file_path: path, old_string: str(raw.old_string), new_string: str(raw.new_string) } };
    case "write":
      return { name: "Write", input: { file_path: path, content: str(raw.content) } };
    case "grep":
      return { name: "Grep", input: raw };
    case "list_dir":
      return { name: "LS", input: raw };
    case "run_terminal_command":
      return { name: "Bash", input: raw };
    case "web_search":
      return { name: "WebSearch", input: raw };
    case "todo_write":
      return { name: "TodoWrite", input: raw };
    case "spawn_subagent":
      return { name: "Task", input: raw };
    case "use_tool":
      return { name: mcpName(str(raw.tool_name)) || tool, input: obj(raw.tool_input) };
    default:
      return { name: tool, input: raw };
  }
}

const textOf = (content: unknown): string => {
  const c = obj(content);
  return c.type === "text" ? str(c.text) : "";
};

export class GrokChunks {
  /** What each step is, since an update names only what changed. */
  private readonly steps = new Map<string, { tool: string; raw: Json; path: string }>();

  read(update: Json): StreamChunk[] {
    switch (update.sessionUpdate) {
      case "agent_message_chunk": {
        const content = textOf(update.content);
        return content ? [{ type: "text", content }] : [];
      }
      case "agent_thought_chunk": {
        const content = textOf(update.content);
        return content ? [{ type: "thinking", content }] : [];
      }
      case "tool_call":
      case "tool_call_update":
        return this.step(update);
      default:
        return [];
    }
  }

  private step(update: Json): StreamChunk[] {
    const id = str(update.toolCallId);
    if (!id) return [];
    const known = this.steps.get(id);
    const about = obj(obj(update._meta)["x.ai/tool"]);
    const now = {
      tool: str(about.name) || known?.tool || str(update.title) || "tool",
      raw: { ...known?.raw, ...obj(update.rawInput) },
      path: str(obj(about.input).path) || known?.path || "",
    };
    this.steps.set(id, now);
    const said: StreamChunk[] = [];
    if (!known || update.rawInput !== undefined) said.push({ type: "tool_use", id, ...stepOf(now.tool, now.raw, now.path) });
    if (update.status === "completed" || update.status === "failed") {
      const content = list(update.content).map((c) => textOf(c.content)).filter(Boolean).join("\n");
      said.push({ type: "tool_result", id, content, isError: update.status === "failed" });
    }
    return said;
  }
}
