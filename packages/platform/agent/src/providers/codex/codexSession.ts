// Codex, run through its app server (https://learn.chatgpt.com/docs/app-server)
// with the account the person is signed in to on this machine.

import type { AgentReadiness } from "../../core/agents";
import { inTime, modelsWith, type AgentModels } from "../../core/models";
import type { AgentSession, AgentSessionParams, SessionTools } from "../../core/session";
import { askedBlocks } from "../../core/files";
import { applyChunk } from "../../core/turns";
import { startAgentCli } from "../../runtime/installedCli";
import { list, obj, str, type Json, type JsonRpc } from "../../runtime/jsonRpc";
import { sessionOverRpc } from "../../runtime/rpcSession";
import type { ChatTurn } from "../../sessions/types";
import { CodexChunks } from "./codexChunks";
import { newestCodex, tooOld } from "./codexCli";

const start = async (cwd: string): Promise<JsonRpc> => startAgentCli("codex", ["app-server"], cwd, (await newestCodex())?.file);

/** Reading a past conversation by pages was still marked experimental in the older ones we run. */
async function greet(rpc: JsonRpc): Promise<void> {
  await rpc.request("initialize", { clientInfo: { name: "markbase", title: "Markbase", version: "1" }, capabilities: { experimentalApi: true } });
  rpc.notify("initialized");
}

/** One more tool server for this conversation, over the person's own settings. Nobody is there to approve a call, and it is ours. */
const withTools = ({ name, url, token }: SessionTools) => ({
  config: { [`mcp_servers.${name}`]: { url, http_headers: { Authorization: `Bearer ${token}` }, default_tools_approval_mode: "approve" } },
});

export async function openCodexSession(params: AgentSessionParams): Promise<AgentSession> {
  return codexSessionOver(await start(params.cwd), params);
}

/** Over a program already running, or a test's stand-in for one. */
export function codexSessionOver(rpc: JsonRpc, { cwd, resume, tools }: AgentSessionParams): AgentSession {
  return sessionOverRpc("codex", rpc, (say) => {
    let thread = "";
    let turn: string | null = null;
    let stopWanted = false;
    let finished: (() => void) | null = null;
    let chunks = new CodexChunks();
    /** What the conversation is on, and what was asked for. */
    let model = "";
    let effort = "";
    let wanted = "";

    /** What to say to change it. Codex keeps the effort it was at, which the other model may not have. */
    const switched = async (): Promise<Json> => {
      if (!wanted || wanted === model) return {};
      const next = effort ? (await listed(rpc)).find((m) => m.model === wanted) : undefined;
      const fits = !next || list(next.supportedReasoningEfforts).some((e) => e.reasoningEffort === effort);
      return { model: wanted, ...(!fits && { effort: next.defaultReasoningEffort }) };
    };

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
        // It may change the files of the vault, and nothing else on the machine.
        const rules = { cwd, approvalPolicy: "never", sandbox: "workspace-write", ...(tools && withTools(tools)) };
        const opened = resume
          ? await rpc.request("thread/resume", { threadId: resume, excludeTurns: true, ...rules })
          : await rpc.request("thread/start", rules);
        thread = str(obj(opened.thread).id);
        model = str(opened.model);
        effort = str(opened.reasoningEffort);
        return thread;
      },
      async ask(prompt, looks) {
        chunks = new CodexChunks();
        turn = null;
        stopWanted = false;
        const done = new Promise<void>((resolve) => (finished = resolve));
        // It takes pictures, by their path. A PDF it reads from the text beside it.
        const pictures = looks.flatMap(({ mediaType, path }) => (path && mediaType.startsWith("image/") ? [{ type: "localImage", path }] : []));
        const change = await switched();
        const begun = await rpc.request("turn/start", { threadId: thread, input: [{ type: "text", text: prompt, text_elements: [] }, ...pictures], ...change });
        if (change.model) model = str(change.model);
        if (change.effort) effort = str(change.effort);
        turn = str(obj(begun.turn).id);
        if (stopWanted) await interrupt().catch(() => {});
        await Promise.race([done, rpc.died]);
      },
      setModel(next) {
        wanted = next;
      },
      async stop() {
        stopWanted = true;
        if (turn) await interrupt();
      },
    };
  });
}

export async function codexReadiness(cwd: string): Promise<AgentReadiness> {
  const cli = await newestCodex();
  if (!cli) return "not-installed";
  if (tooOld(cli)) return "outdated";
  const rpc = await start(cwd);
  try {
    await greet(rpc);
    const { account, requiresOpenaiAuth } = await rpc.request("account/read", {});
    return account || requiresOpenaiAuth === false ? "ready" : "signed-out";
  } finally {
    rpc.close();
  }
}

/** The models it offers the account signed in here. */
async function listed(rpc: JsonRpc): Promise<Json[]> {
  const models: Json[] = [];
  let cursor: string | null = null;
  do {
    const page: Json = await rpc.request("model/list", { cursor });
    models.push(...list(page.data).filter((m) => m.hidden !== true));
    cursor = str(page.nextCursor) || null;
  } while (cursor);
  return models;
}

/** Over a program already running, which it ends. */
export async function codexModelsOver(rpc: JsonRpc, cwd: string): Promise<AgentModels> {
  const ask = async (): Promise<AgentModels> => {
    await greet(rpc);
    const models = await listed(rpc);
    const { config } = await rpc.request("config/read", { cwd }).catch((): Json => ({}));
    const standard = str(obj(config).model) || str(models.find((m) => m.isDefault === true)?.model) || null;
    return modelsWith(models.map((m) => ({ id: str(m.model), name: str(m.displayName) || str(m.model), about: str(m.description) })), standard);
  };
  return inTime(ask()).finally(() => rpc.close());
}

export const readCodexModels = async (cwd: string): Promise<AgentModels> => codexModelsOver(await start(cwd), cwd);

const PAGE = 50;

/** A past conversation, read back from Codex; null when this machine does not have it. */
export async function readCodexTranscript(cwd: string, threadId: string): Promise<ChatTurn[] | null> {
  const rpc = await start(cwd);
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
