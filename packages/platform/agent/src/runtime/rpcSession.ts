// A conversation with an agent that is run over JSON-RPC. What Codex and Grok
// have in common is here: messages wait their turn, a stop is not a failure,
// and a program that dies says so. What each says is in providers/.

import { CHAT_AGENT_NAMES, type InstalledAgent } from "../core/agents";
import type { Look } from "../core/files";
import type { AgentSession, SessionEvent } from "../core/session";
import type { StreamChunk } from "../core/types/chat";
import { CliExitedError, exitedWithoutEnding } from "../providers/claude/runtime/cliExitWatch";
import { MessageQueue } from "../providers/claude/runtime/messageQueue";
import type { JsonRpc } from "./jsonRpc";

/** One agent's side of a conversation. */
export interface RpcConversation {
  /** Greet the program and open the conversation (or the one to resume): its id. */
  open(): Promise<string>;
  /** Ask, and settle when the agent has finished with it. A failure is a chunk, or thrown. */
  ask(prompt: string, looks: readonly Look[]): Promise<void>;
  /** The model to ask with from now on. */
  setModel(model: string): void;
  /** Stop what is being asked. `ask` settles as it lands. */
  stop(): Promise<void>;
}

export function sessionOverRpc(
  agent: InstalledAgent,
  rpc: JsonRpc,
  conversation: (say: (chunk: StreamChunk) => void) => RpcConversation
): AgentSession {
  const out = new MessageQueue<SessionEvent>();
  const prompts = new MessageQueue<{ prompt: string; looks: readonly Look[] }>();
  /** Sent and not begun; and how many of those a stop has dropped. */
  let waiting = 0;
  let skip = 0;
  let id: string | null = null;
  let closed = false;
  let failure: Error | null = null;
  /** A stop is landing: what the agent says on its way down is not part of the answer. */
  let stopping = false;
  let asking = false;

  const say = (chunk: StreamChunk) => {
    if (!stopping) out.push({ kind: "chunk", chunk });
  };
  const talk = conversation(say);

  rpc.onExit((info) => {
    if (!closed) failure ??= new CliExitedError(exitedWithoutEnding(CHAT_AGENT_NAMES[agent], info), info);
    prompts.end();
    out.end();
  });

  const run = async (): Promise<void> => {
    id = await talk.open();
    out.push({ kind: "chunk", chunk: { type: "session", sessionId: id } });
    for await (const { prompt, looks } of prompts) {
      waiting -= 1;
      const dropped = skip > 0;
      if (dropped) skip -= 1;
      else {
        asking = true;
        try {
          await talk.ask(prompt, looks);
        } catch (e) {
          if (closed || rpc.ended) return;
          say({ type: "error", content: e instanceof Error ? e.message : String(e) });
        }
        asking = false;
      }
      const stopped = dropped || stopping;
      stopping = false;
      // Another message was sent as this one stopped: that is the turn they are waiting for.
      if (stopped && waiting > 0) continue;
      out.push({ kind: "turn-end" });
    }
  };

  let started = false;
  return {
    send(prompt, looks = []) {
      waiting += 1;
      prompts.push({ prompt, looks });
      if (started) return;
      started = true;
      run().catch((e: unknown) => {
        // The program ending says more than the request it left unanswered.
        if (!closed && !rpc.ended) failure = e instanceof Error ? e : new Error(String(e));
        if (!rpc.ended) out.end();
        rpc.close();
      });
    },
    async setModel(model) {
      talk.setModel(model);
    },
    async interrupt() {
      skip = waiting;
      if (!asking || stopping) return;
      stopping = true;
      await talk.stop().catch(() => {});
    },
    close() {
      closed = true;
      prompts.end();
      out.end();
      rpc.close();
    },
    async *events() {
      yield* out;
      if (failure) throw failure;
    },
    providerSessionId: () => id,
  };
}
