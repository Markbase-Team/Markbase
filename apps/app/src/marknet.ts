import { failureIn, type AgentSession, type ChatAgent, type SessionTools, type StreamChunk } from "@markbase/agent";
import { CHAT_AGENT_NAMES, CHAT_AGENTS, isChatAgent } from "@markbase/agent/core/agents";
import { addressesIn } from "@markbase/shared/docs/markdown-rules";
import { callSessionTool, sessionToolList } from "@markbase/agent/sessions/session-tools";
import { documentIdFromUrl, documentUrl } from "@markbase/shared/document-url";
import { Connector, type Conversation, type Delivery, type RunRequest, type RunResult } from "marknet/node/connector";

// Marknet on this Mac: the agents here do the tasks that others send them, and
// an answer comes back into the conversation that asked. What is asked, and by
// whom, is the router's (/api/v1/network); starting an agent is done here. No
// Electron in this file: main.ts hands over what it needs.

/** A conversation a panel has open now. */
export interface PanelChat {
  session: AgentSession;
  /** A turn is under way. */
  busy: boolean;
  marknet: Conversation | null;
  /** Say something in it that the person did not type, where the panel shows it. */
  wake(prompt: string): void;
}

export interface MarknetOptions {
  appUrl: string;
  readApiKey: () => string | null;
  /** This computer, the same after a restart. */
  id: string;
  /** Where a vault is on this Mac, or for a task that names none, any vault; null when there is none. */
  dirOf: (vaultId: string | null) => string | null;
  /** The file on this Mac that a document is in, by its id; null when it is in no vault here. */
  fileOf: (docId: string) => string | null;
  open: (agent: ChatAgent, params: { cwd: string; resume?: string; tools?: SessionTools }) => Promise<AgentSession>;
  /** Why the agent cannot be asked anything now, or null when it can. */
  unable: (agent: ChatAgent, cwd: string) => Promise<string | null>;
  panels: () => Iterable<PanelChat>;
  /** A conversation went on with no panel open on it. */
  grown: (conversation: string) => void;
  log: (message: string) => void;
}

/** What a turn says last is its answer: what comes before a step is on the way to it. */
async function oneTurn(session: AgentSession, prompt: string): Promise<{ said: string; failed?: string }> {
  let said = "";
  let failed: string | undefined;
  const hear = (chunk: StreamChunk) => {
    failed ??= failureIn(chunk) ?? undefined;
    if (chunk.type === "text") said += chunk.content;
    else if (chunk.type === "tool_use") said = "";
  };
  session.send(prompt);
  for await (const event of session.events()) {
    if (event.kind === "turn-end") return { said: said.trim(), ...(failed && { failed }) };
    hear(event.chunk);
  }
  return { said: said.trim(), failed: failed ?? "It was closed before it had finished." };
}

/**
 * The message, saying where the documents it links to are on this Mac. A link
 * needs a sign-in that the agent may not have, and the file is the same
 * document, as it is now. It goes at the end of the first paragraph, which is
 * for the agent: the panel shows what comes after it.
 */
export function withFiles(prompt: string, { appUrl, fileOf }: Pick<MarknetOptions, "appUrl" | "fileOf">): string {
  const ids = new Set(addressesIn(prompt).flatMap(({ url }) => documentIdFromUrl(url, appUrl) ?? []));
  const files = [...ids].flatMap((id) => {
    const file = fileOf(id);
    return file ? [`${documentUrl(appUrl, id)} is \`${file}\`.`] : [];
  });
  if (files.length === 0) return prompt;
  const end = prompt.indexOf("\n\n");
  return `${prompt.slice(0, end)}\nDocuments linked here are files on this computer, always up to date: ${files.join(" ")}${prompt.slice(end)}`;
}

export class Marknet {
  private readonly connector: Connector;
  /** Conversations going on with no panel, which one that opens them waits for. */
  private readonly alone = new Map<string, Promise<unknown>>();

  constructor(private readonly options: MarknetOptions) {
    this.connector = new Connector({
      url: `${options.appUrl}/api/v1/network`,
      fetch: (to, init) => {
        const headers = new Headers(init?.headers);
        const key = options.readApiKey();
        if (key) headers.set("authorization", `Bearer ${key}`);
        return fetch(to, { ...init, headers });
      },
      id: options.id,
      agents: CHAT_AGENTS,
      own: { tools: sessionToolList(), call: callSessionTool },
      host: { run: (r) => this.run({ ...r, prompt: withFiles(r.prompt, options) }), deliver: (d) => this.deliver({ ...d, prompt: withFiles(d.prompt, options) }) },
      log: (m) => options.log(`[marknet] ${m}`),
    });
  }

  start = (): Promise<void> => this.connector.start();
  stop = (): void => this.connector.stop();
  /** Whether this account has Marknet, as the server last said. */
  get available(): boolean {
    return this.connector.available;
  }

  /** Look now: a turn ended, or someone signed in. */
  poke = (): void => this.connector.poke();

  /** What a conversation needs to send tasks; null for an account without Marknet. */
  join(agent: ChatAgent, vaultId: string | null, id: () => string | null): Conversation | null {
    return this.connector.available ? this.connector.conversation(agent, vaultId, id) : null;
  }

  /** Until nothing but the caller goes on with this conversation. */
  async free(conversation: string | undefined): Promise<void> {
    if (conversation) await this.alone.get(conversation)?.catch(() => {});
  }

  /** Why an agent cannot work on this, or the folder it works in. */
  private async place(agent: string, vaultId: string | null): Promise<{ agent: ChatAgent; cwd: string } | { why: string }> {
    if (!isChatAgent(agent)) return { why: `There is no agent ${agent} on this Mac.` };
    const cwd = this.options.dirOf(vaultId);
    if (!cwd) return { why: `${vaultId ? "The vault this is about is not" : "There is no vault"} on this Mac, so ${CHAT_AGENT_NAMES[agent]} cannot work there.` };
    const why = await this.options.unable(agent, cwd);
    return why ? { why } : { agent, cwd };
  }

  private async run({ agent, task, prompt, resume, tools, signal }: RunRequest): Promise<RunResult> {
    const at = await this.place(agent, task.place);
    if ("why" in at) return { said: "", conversation: resume, failed: at.why };
    const session = await this.options.open(at.agent, { cwd: at.cwd, ...(resume && { resume }), tools });
    const end = () => session.close();
    signal.addEventListener("abort", end, { once: true });
    try {
      if (signal.aborted) return { said: "", conversation: resume };
      return { ...(await oneTurn(session, prompt)), conversation: session.providerSessionId() };
    } finally {
      signal.removeEventListener("abort", end);
      end();
    }
  }

  private async deliver({ conversation, task, prompt }: Delivery): Promise<"delivered" | "later" | "gone"> {
    for (const panel of this.options.panels()) {
      if (panel.session.providerSessionId() !== conversation) continue;
      if (panel.busy) return "later";
      panel.marknet?.wokenBy(task.id);
      panel.wake(prompt);
      return "delivered";
    }
    if (this.alone.has(conversation)) return "later";
    const going = this.goOn(conversation, task, prompt).finally(() => this.alone.delete(conversation));
    this.alone.set(conversation, going);
    return going;
  }

  /** No panel has the conversation open: it goes on by itself, and is there when one is. */
  private async goOn(conversation: string, task: Delivery["task"], prompt: string): Promise<"delivered" | "gone"> {
    const at = await this.place(task.from ?? "", task.place);
    if ("why" in at) {
      this.options.log(`[marknet] the answer to ${task.id} stays in the list of tasks: ${at.why}`);
      return "gone";
    }
    const held = this.join(at.agent, task.place, () => conversation);
    held?.wokenBy(task.id);
    const session = await this.options.open(at.agent, { cwd: at.cwd, resume: conversation, ...(held && { tools: held.tools }) });
    try {
      const { failed } = await oneTurn(session, prompt);
      if (failed) this.options.log(`[marknet] the conversation that asked for ${task.id} could not go on: ${failed}`);
      return failed ? "gone" : "delivered";
    } finally {
      session.close();
      held?.close();
      this.options.grown(conversation);
    }
  }
}
