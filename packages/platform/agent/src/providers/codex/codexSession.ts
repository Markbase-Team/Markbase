// Codex, run through its app server (https://learn.chatgpt.com/docs/app-server)
// with the account the person is signed in to on this machine.

import type { AgentReadiness } from "../../core/agents";
import type { AgentSession, AgentSessionParams, SessionTools } from "../../core/session";
import { askedBlocks } from "../../core/files";
import { applyChunk } from "../../core/turns";
import type { Fence } from "../../runtime/fence";
import { startAgentCli } from "../../runtime/installedCli";
import { list, obj, str, type Json, type JsonRpc } from "../../runtime/jsonRpc";
import { sessionOverRpc } from "../../runtime/rpcSession";
import type { ChatTurn } from "../../sessions/types";
import { CodexChunks } from "./codexChunks";

const start = (cwd: string, fence?: Fence): JsonRpc => startAgentCli("codex", ["app-server"], cwd, fence);

async function greet(rpc: JsonRpc): Promise<void> {
  await rpc.request("initialize", { clientInfo: { name: "markbase", title: "Markbase", version: "1" }, capabilities: null });
  rpc.notify("initialized");
}

/** One more tool server for this conversation, over the person's own settings. Nobody is there to approve a call, and it is ours. */
const withTools = ({ name, url, token }: SessionTools) => ({
  config: { [`mcp_servers.${name}`]: { url, http_headers: { Authorization: `Bearer ${token}` }, default_tools_approval_mode: "approve" } },
});

export function openCodexSession(params: AgentSessionParams): AgentSession {
  return codexSessionOver(start(params.cwd, params.fence), params);
}

/** Over a program already running, or a test's stand-in for one. */
export function codexSessionOver(rpc: JsonRpc, { cwd, resume, tools, fence }: AgentSessionParams): AgentSession {
  return sessionOverRpc("codex", rpc, (say) => {
    let thread = "";
    let turn: string | null = null;
    let stopWanted = false;
    let finished: (() => void) | null = null;
    let chunks = new CodexChunks();

    rpc.onNotify = (method, params) => {
      // An agent it started has a conversation of its own.
      if (str(params.threadId) !== thread) return;
      for (const chunk of chunks.read(method, params)) say(chunk);
      if (method !== "turn/completed") return;
      const { status, error } = obj(params.turn);
      if (status === "failed") say({ type: "error", content: str(obj(error).message) || "Codex could not finish this." });
      finished?.();
    };
    const interrupt = async () => void (await rpc.request("turn/interrupt", { threadId: thread, turnId: turn }));

    return {
      async open() {
        await greet(rpc);
        // It may change the files of the vault, and nothing else on the machine. macOS
        // does not put one sandbox in another, so inside the fence its own is off.
        const rules = { cwd, approvalPolicy: "never", sandbox: fence ? "danger-full-access" : "workspace-write", ...(tools && withTools(tools)) };
        const opened = resume
          ? await rpc.request("thread/resume", { threadId: resume, excludeTurns: true, ...rules })
          : await rpc.request("thread/start", rules);
        thread = str(obj(opened.thread).id);
        return thread;
      },
      async ask(prompt, looks) {
        chunks = new CodexChunks();
        turn = null;
        stopWanted = false;
        const done = new Promise<void>((resolve) => (finished = resolve));
        // It takes pictures, by their path. A PDF it reads from the text beside it.
        const pictures = looks.flatMap(({ mediaType, path }) => (path && mediaType.startsWith("image/") ? [{ type: "localImage", path }] : []));
        const begun = await rpc.request("turn/start", { threadId: thread, input: [{ type: "text", text: prompt, text_elements: [] }, ...pictures] });
        turn = str(obj(begun.turn).id);
        if (stopWanted) await interrupt().catch(() => {});
        await Promise.race([done, rpc.died]);
      },
      async stop() {
        stopWanted = true;
        if (turn) await interrupt();
      },
    };
  });
}

export async function codexReadiness(cwd: string, fence?: Fence): Promise<AgentReadiness> {
  const rpc = start(cwd, fence);
  try {
    await greet(rpc);
    const { account, requiresOpenaiAuth } = await rpc.request("account/read", {});
    return account || requiresOpenaiAuth === false ? "ready" : "signed-out";
  } finally {
    rpc.close();
  }
}

const PAGE = 50;

/** A past conversation, read back from Codex; null when this machine does not have it. */
export async function readCodexTranscript(cwd: string, threadId: string, fence?: Fence): Promise<ChatTurn[] | null> {
  const rpc = start(cwd, fence);
  try {
    await greet(rpc);
    const items: Json[] = [];
    let cursor: string | null = null;
    do {
      const page: Json = await rpc.request("thread/turns/list", { threadId, limit: PAGE, sortDirection: "asc", itemsView: "full", cursor });
      for (const turn of list(page.data)) items.push(...list(turn.items));
      cursor = str(page.nextCursor) || null;
    } while (cursor);
    return codexTurns(items);
  } catch {
    return null;
  } finally {
    rpc.close();
  }
}

export function codexTurns(items: Json[]): ChatTurn[] {
  let turns: ChatTurn[] = [];
  let chunks = new CodexChunks();
  for (const item of items) {
    if (item.type === "userMessage") {
      const text = list(item.content).map((c) => str(c.text)).filter(Boolean).join("\n");
      const n = turns.length;
      turns = [...turns, { id: `t${n + 1}`, role: "user", blocks: askedBlocks(text) }, { id: `t${n + 2}`, role: "assistant", blocks: [] }];
      chunks = new CodexChunks();
    } else for (const chunk of chunks.completed(item)) turns = applyChunk(turns, chunk);
  }
  return turns;
}
