// Grok Build, run through its agent mode, which speaks the Agent Client Protocol
// (https://docs.grok.com/build/cli/headless-scripting), with the account the
// person is signed in to on this machine.

import type { AgentReadiness } from "../../core/agents";
import { inTime, modelsWith, type AgentModels } from "../../core/models";
import type { AgentSession, AgentSessionParams, SessionTools } from "../../core/session";
import { askedBlocks } from "../../core/files";
import { applyChunk } from "../../core/turns";
import { findAgentCli, startAgentCli } from "../../runtime/installedCli";
import { list, obj, str, type Json, type JsonRpc } from "../../runtime/jsonRpc";
import { sessionOverRpc } from "../../runtime/rpcSession";
import type { ChatTurn } from "../../sessions/types";
import { GrokChunks } from "./grokChunks";

/** It does not ask before each step: nobody is in a terminal to answer. Claude runs the same way here. */
const start = (cwd: string): JsonRpc => startAgentCli("grok", ["--no-auto-update", "agent", "--no-leader", "--always-approve", "stdio"], cwd);

/** The way in that opens a browser. Any other it offers is a sign-in it already has. */
const BROWSER_SIGN_IN = "grok.com";

/** The sign-in it has, or null where there is none, whether it takes pictures, and its models. */
async function greet(rpc: JsonRpc): Promise<{ signIn: string | null; seesPictures: boolean; models: Json }> {
  const said = await rpc.request("initialize", {
    protocolVersion: 1,
    clientInfo: { name: "markbase", version: "1" },
    clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
  });
  return {
    signIn: list(said.authMethods).map((m) => str(m.id)).find((id) => id && id !== BROWSER_SIGN_IN) ?? null,
    seesPictures: obj(obj(said.agentCapabilities).promptCapabilities).image === true,
    models: obj(obj(said._meta).modelState),
  };
}

/** Whether it takes pictures. */
async function signIn(rpc: JsonRpc): Promise<boolean> {
  const { signIn: methodId, seesPictures } = await greet(rpc);
  if (!methodId) throw new Error("Authentication required");
  await rpc.request("authenticate", { methodId, _meta: { headless: true } });
  return seesPictures;
}

export function openGrokSession(params: AgentSessionParams): AgentSession {
  return grokSessionOver(start(params.cwd), params);
}

/** A tool server for this conversation, as the protocol names one. */
const serverOf = ({ name, url, token }: SessionTools) => ({ type: "http", name, url, headers: [{ name: "Authorization", value: `Bearer ${token}` }] });

/** How a turn can end short of an answer. */
const CUT_SHORT: Record<string, string> = {
  max_tokens: "Grok stopped here: its answer reached the longest it can be.",
  max_turn_requests: "Grok stopped here: it reached the most steps it takes for one message.",
  refusal: "Grok declined to go on with this.",
};

/** Over a program already running, or a test's stand-in for one. */
export function grokSessionOver(rpc: JsonRpc, { cwd, resume, tools }: AgentSessionParams): AgentSession {
  return sessionOverRpc("grok", rpc, (say) => {
    let session = "";
    let window = 0;
    /** Its models, the one the conversation is on, and the one asked for. */
    let models: Json[] = [];
    let model = "";
    let wanted = "";
    const isOn = (id: string): void => {
      model = id;
      window = Number(obj(models.find((m) => m.modelId === id)?._meta).totalContextTokens) || 0;
    };
    let seesPictures = false;
    const chunks = new GrokChunks();

    rpc.onNotify = (method, params) => {
      // What it says before it is asked is the past conversation, being read back.
      if (method !== "session/update" || !session || params.sessionId !== session || obj(params._meta).isReplay) return;
      for (const chunk of chunks.read(obj(params.update))) say(chunk);
    };
    // Asked for in spite of --always-approve, it is a step to leave to a person.
    rpc.onRequest = (method, params) => {
      if (method !== "session/request_permission") return undefined;
      const no = list(params.options).find((o) => str(o.kind).startsWith("reject"));
      return { outcome: no ? { outcome: "selected", optionId: str(no.optionId) } : { outcome: "cancelled" } };
    };

    return {
      async open() {
        seesPictures = await signIn(rpc);
        const mcpServers = tools ? [serverOf(tools)] : [];
        const opened = resume
          ? await rpc.request("session/load", { sessionId: resume, cwd, mcpServers })
          : await rpc.request("session/new", { cwd, mcpServers });
        session = resume ?? str(opened.sessionId);
        const state = obj(opened.models);
        models = list(state.availableModels);
        isOn(str(state.currentModelId));
        return session;
      },
      setModel(next) {
        wanted = next;
      },
      async ask(prompt, looks) {
        if (wanted && wanted !== model) {
          await rpc.request("session/set_model", { sessionId: session, modelId: wanted });
          isOn(wanted);
        }
        // Where it takes none, it has them as files: the note says where.
        const pictures = seesPictures ? looks.filter((l) => l.mediaType.startsWith("image/")).map(({ mediaType, data }) => ({ type: "image", mimeType: mediaType, data })) : [];
        const ended = await rpc.request("session/prompt", { sessionId: session, prompt: [{ type: "text", text: prompt }, ...pictures] });
        const short = CUT_SHORT[str(ended.stopReason)];
        if (short) say({ type: "notice", content: short, level: "warning" });
        const tokens = Number(obj(ended._meta).totalTokens);
        if (window > 0 && tokens > 0) {
          const percentage = Math.min(100, Math.round((tokens / window) * 100));
          say({ type: "usage", usage: { inputTokens: tokens, contextWindow: window, contextTokens: tokens, percentage } });
        }
      },
      async stop() {
        rpc.notify("session/cancel", { sessionId: session });
      },
    };
  });
}

export async function grokReadiness(cwd: string): Promise<AgentReadiness> {
  if (!findAgentCli("grok")) return "not-installed";
  const rpc = start(cwd);
  try {
    return (await greet(rpc)).signIn ? "ready" : "signed-out";
  } finally {
    rpc.close();
  }
}

/** Over a program already running, which it ends. It says them as it is greeted. */
export async function grokModelsOver(rpc: JsonRpc): Promise<AgentModels> {
  const ask = async (): Promise<AgentModels> => {
    const { models } = await greet(rpc);
    const all = list(models.availableModels).map((m) => ({ id: str(m.modelId), name: str(m.name) || str(m.modelId), about: str(m.description) }));
    return modelsWith(all, str(models.currentModelId) || null);
  };
  return inTime(ask()).finally(() => rpc.close());
}

export const readGrokModels = (cwd: string): Promise<AgentModels> => grokModelsOver(start(cwd));

/** A past conversation, read back from Grok; null when this machine does not have it. */
export async function readGrokTranscript(cwd: string, sessionId: string): Promise<ChatTurn[] | null> {
  const rpc = start(cwd);
  const updates: Json[] = [];
  rpc.onNotify = (method, params) => {
    if (method === "session/update" && params.sessionId === sessionId) updates.push(obj(params.update));
  };
  try {
    await signIn(rpc);
    await rpc.request("session/load", { sessionId, cwd, mcpServers: [] });
    return grokTurns(updates);
  } catch {
    return null;
  } finally {
    rpc.close();
  }
}

export function grokTurns(updates: Json[]): ChatTurn[] {
  let turns: ChatTurn[] = [];
  const chunks = new GrokChunks();
  for (const update of updates) {
    if (update.sessionUpdate === "user_message_chunk") {
      const text = str(obj(update.content).text);
      const n = turns.length;
      const asked = turns[n - 2];
      const answer = turns[n - 1];
      // A message can come in parts.
      if (asked?.blocks[0]?.kind === "text" && answer?.blocks.length === 0) {
        const whole = { ...asked, blocks: [{ kind: "text" as const, text: asked.blocks[0].text + text }] };
        turns = [...turns.slice(0, -2), whole, answer];
      } else turns = [...turns, { id: `t${n + 1}`, role: "user", blocks: [{ kind: "text", text }] }, { id: `t${n + 2}`, role: "assistant", blocks: [] }];
    } else for (const chunk of chunks.read(update)) turns = applyChunk(turns, chunk);
  }
  return turns.map((t) => (t.role === "user" ? { ...t, blocks: t.blocks.flatMap((b) => (b.kind === "text" ? askedBlocks(b.text) : [b])) } : t));
}
