import type { ChatSessionMeta, ChatTurn, StreamChunk } from "@markbase/agent";
import { createTransformStreamState } from "@markbase/agent/providers/claude/stream/toolInputStreamState";
import { api, ApiError } from "@markbase/shared/api-client";
import type { HostedAllowance, HostedEvent, HostedModel, HostedRefusal } from "@markbase/shared/docs";
import { hostedFiles } from "./agent-files";
import type { AgentPort, Outcome } from "./ports";

// Markbase's Claude behind the port the Mac app's Claude Code has, so that the
// first screen, the panel and the document being written are the same ones. It
// works on the server (server/hosted-agent.ts): the conversation is kept
// there, and leaving the page ends nothing but the listening.

const LOST = "The connection was lost. What Markbase's Claude did is saved: open the page again to see it.";

/** The lines of a streamed body, each as it is whole. */
async function* linesIn(body: ReadableStream<Uint8Array>): AsyncGenerator<HostedEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let rest = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      const lines = (rest + decoder.decode(value, { stream: true })).split("\n");
      rest = lines.pop() ?? "";
      for (const line of lines) if (line) yield JSON.parse(line) as HostedEvent;
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
}

/** Turns the answer's events into the pieces the panel takes from any agent. */
export function hostedChunks(): (event: HostedEvent) => StreamChunk[] {
  // A file's text shows as it is written: the call's input is read while it is still arriving.
  const inputs = createTransformStreamState();
  const indexes = new Map<string, number>();
  return (event) => {
    switch (event.type) {
      case "chat":
        return [{ type: "session", sessionId: event.id }];
      case "text":
        return [{ type: "text", content: event.text }];
      case "tool":
        indexes.set(event.id, indexes.size);
        inputs.registerToolUse(null, indexes.size - 1, { id: event.id, name: event.name, input: {} });
        return [{ type: "tool_use", id: event.id, name: event.name, input: {} }];
      case "tool-input": {
        const so_far = inputs.applyInputJsonDelta(null, indexes.get(event.id) ?? -1, event.delta);
        return so_far ? [{ type: "tool_use", ...so_far }] : [];
      }
      case "tool-call":
        return [{ type: "tool_use", id: event.id, name: event.name, input: event.input }];
      case "tool-result":
        return [{ type: "tool_result", id: event.id, content: "", ...(event.refused && { isError: true }) }];
      case "notice":
        return [{ type: "notice", content: event.text, level: "info" }];
      default:
        return [];
    }
  };
}

interface Listeners {
  chunk?: (chunk: StreamChunk) => void;
  end?: (result: Outcome) => void;
  /** Counts what was started, so that the end of one that was stopped is not taken for the next one's. */
  run: number;
}

export function hostedAgentPort(): AgentPort {
  const chats = new Map<string, Listeners>();
  const chatFor = (id: string): Listeners => {
    const held = chats.get(id) ?? { run: 0 };
    chats.set(id, held);
    return held;
  };
  const at = (vaultId: string, rest = "") => `/api/v1/vaults/${encodeURIComponent(vaultId)}/claude${rest}`;
  const vaultOf = new Map<string, string>();

  let allowance: HostedAllowance | null = null;
  let models: readonly HostedModel[] = [];
  const watching = new Set<() => void>();
  const allow = (next: HostedAllowance): void => {
    allowance = next;
    watching.forEach((w) => w());
  };
  const read = async (vaultId: string, docId?: string): Promise<ChatSessionMeta[]> => {
    const answer = await api.json<{ allowance: HostedAllowance; chats: ChatSessionMeta[]; models?: HostedModel[] }>(at(vaultId, docId ? `?doc=${encodeURIComponent(docId)}` : ""));
    models = answer.models ?? [];
    allow(answer.allowance);
    return answer.chats;
  };

  /** Hear the answer out, and say how it ended. */
  async function listen(body: ReadableStream<Uint8Array>, chat: Listeners): Promise<void> {
    const { run } = chat;
    const chunksOf = hostedChunks();
    let result: Outcome = { ok: false, error: LOST };
    try {
      for await (const event of linesIn(body)) {
        if (event.type === "end") {
          allow(event.allowance);
          result = event.error === null ? { ok: true } : { ok: false, error: event.error };
          break;
        }
        if (chat.run !== run) return;
        for (const chunk of chunksOf(event)) chat.chunk?.(chunk);
      }
    } catch {
      // The connection went: said below.
    }
    if (chat.run === run) chat.end?.(result);
  }

  return {
    hosted: {
      current: () => allowance,
      models: () => models,
      onChange: (cb) => {
        watching.add(cb);
        return () => void watching.delete(cb);
      },
      read: async (vaultId) => void (await read(vaultId)),
    },
    // There is nothing to sign in to.
    signIn: {
      status: () => Promise.resolve({ loggedIn: true }),
      start: () => {},
      submitCode: () => {},
      cancel: () => {},
      onEvent: () => () => {},
    },
    open: () => Promise.resolve({ ok: false, error: "This opens from the Mac app." }),
    chat: {
      async start(sessionId, { prompt, message, vaultId, docId, resume, model, files = [] }) {
        const chat = chatFor(sessionId);
        chat.run += 1;
        vaultOf.set(sessionId, vaultId);
        try {
          const told = await hostedFiles(files, prompt);
          const res = await api.request(at(vaultId), {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              message,
              prompt: told.prompt,
              chat: resume,
              doc: docId,
              model,
              ...(files.length > 0 && { files: told.files, attached: files.map(({ name, kind }) => ({ name, kind })) }),
            }),
          });
          if (!res.ok || !res.body) {
            const refusal = (await res.json().catch(() => ({}))) as Partial<HostedRefusal>;
            if (refusal.allowance) allow(refusal.allowance);
            return { ok: false, error: refusal.error ?? `HTTP ${res.status}` };
          }
          void listen(res.body, chat);
          return { ok: true };
        } catch (e) {
          return { ok: false, error: e instanceof ApiError ? e.message : "Markbase couldn't be reached. Check your connection and try again." };
        }
      },
      cancel(sessionId) {
        const vaultId = vaultOf.get(sessionId);
        if (!vaultId) return;
        chatFor(sessionId).run += 1;
        void api.json(at(vaultId, "/stop"), { method: "POST" }).then(() => read(vaultId)).catch(() => {});
      },
      // It goes on by itself, and is there when they come back.
      close(sessionId) {
        chatFor(sessionId).run += 1;
        chats.delete(sessionId);
      },
      onChunk(sessionId, cb) {
        chatFor(sessionId).chunk = cb;
        return () => void delete chatFor(sessionId).chunk;
      },
      onEnd(sessionId, cb) {
        chatFor(sessionId).end = cb;
        return () => void delete chatFor(sessionId).end;
      },
    },
    sessions: {
      list: read,
      get: async (vaultId, id) => (await read(vaultId)).find((c) => c.id === id) ?? null,
      // The server keeps them as they happen.
      save: () => Promise.resolve(),
      delete: () => Promise.reject(new Error("These conversations cannot be deleted here.")),
      transcript: async (vaultId, id) => (await api.json<{ turns: ChatTurn[] }>(at(vaultId, `/chats/${encodeURIComponent(id)}`))).turns,
    },
  };
}
