import { askedBlocks } from "./files";
import type { ChatBlock, ChatTurn } from "../sessions/types";
import type { StreamChunk } from "./types/chat";

/** Fold one stream chunk into the last (assistant) turn. Pure — returns new turns. */
export function applyChunk(turns: ChatTurn[], chunk: StreamChunk): ChatTurn[] {
  // A message nobody typed here: another agent's. Its answer is a turn of its own.
  if (chunk.type === "user_message_start") {
    const id = chunk.itemId ?? `w${turns.length + 1}`;
    return [...turns, { id, role: "user", blocks: askedBlocks(chunk.content) }, { id: `${id}-answer`, role: "assistant", blocks: [] }];
  }
  const last = turns[turns.length - 1];
  if (!last || last.role !== "assistant") return turns;
  const head = turns.slice(0, -1);
  const blocks = last.blocks;

  const withBlocks = (next: ChatBlock[]): ChatTurn[] => [...head, { ...last, blocks: next }];
  const appendTo = (kind: "text" | "thinking", text: string): ChatTurn[] => {
    const tail = blocks[blocks.length - 1];
    if (tail && tail.kind === kind) {
      return withBlocks([...blocks.slice(0, -1), { ...tail, text: tail.text + text }]);
    }
    return withBlocks([...blocks, { kind, text }]);
  };
  const setToolResult = (id: string, content: string, isError?: boolean): ChatTurn[] =>
    withBlocks(
      blocks.map((b) =>
        b.kind === "tool" && b.id === id
          ? { ...b, result: (b.result ?? "") + content, isError: isError ?? b.isError }
          : b
      )
    );

  switch (chunk.type) {
    case "text":
      return appendTo("text", chunk.content);
    case "thinking":
      return appendTo("thinking", chunk.content);
    case "tool_use":
    case "subagent_tool_use": {
      // Streamed tool_use repeats with the same id as its input builds up — upsert
      // by id (update the input in place) rather than pushing a duplicate block.
      const existing = blocks.some((b) => b.kind === "tool" && b.id === chunk.id);
      if (existing) {
        return withBlocks(
          blocks.map((b) =>
            b.kind === "tool" && b.id === chunk.id ? { ...b, name: chunk.name, input: chunk.input } : b
          )
        );
      }
      return withBlocks([
        ...blocks,
        { kind: "tool", id: chunk.id, name: chunk.name, input: chunk.input },
      ]);
    }
    case "tool_result":
    case "subagent_tool_result":
      return setToolResult(chunk.id, chunk.content, chunk.isError);
    case "tool_output":
      return setToolResult(chunk.id, chunk.content);
    case "error":
      return withBlocks([...blocks, { kind: "error", text: chunk.content }]);
    case "notice":
      return withBlocks([...blocks, { kind: "notice", text: chunk.content, level: chunk.level }]);
    case "context_compacted":
      return withBlocks([...blocks, { kind: "notice", text: "Context compacted.", level: "info" }]);
    default:
      return turns;
  }
}

/** Where the agent is told where it is, in front of what a person typed. */
export const CONTEXT_MARK = "[Context]";

/** What stands in front of a person's message, each a paragraph that opens with its mark. */
export const FILES_MARK = "[Files]";

function withoutParagraph(message: string, mark: string): string {
  if (!message.startsWith(mark)) return message;
  const end = message.indexOf("\n\n");
  return end === -1 ? message : message.slice(end + 2);
}

/** The message from the note on its files on (./files.ts), where it has one. */
export const withoutContext = (message: string): string => withoutParagraph(message, CONTEXT_MARK);

/** What the person typed, without either: their message as the panel showed it. */
export const asTyped = (message: string): string => withoutParagraph(withoutContext(message), FILES_MARK);
