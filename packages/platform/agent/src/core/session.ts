import type { Look } from "./files";
import type { StreamChunk } from "./types/chat";

/** What a session reports, in order. */
export type SessionEvent =
  /** A piece of the answer — text, a tool call, usage. */
  | { kind: "chunk"; chunk: StreamChunk }
  /** The agent finished the exchange it was on. Another may follow. */
  | { kind: "turn-end" };

/** A conversation with an agent, whichever it is. It outlives a single turn. */
export interface AgentSession {
  /**
   * Queue a message. It runs when the agent reaches it, so sending during a turn
   * is allowed and is how a follow-up is asked without waiting. `looks` are shown with it, as far as the agent can take them.
   */
  send(prompt: string, looks?: readonly Look[]): void;
  /** Answer with this model from the next message on. Refused by an agent that says at once that it has no such model. */
  setModel(model: string): Promise<void>;
  /** Stop the turn in flight. The session stays open for the next message. */
  interrupt(): Promise<void>;
  /** End the session, and the process with it. */
  close(): void;
  /** Everything the session produces, until it is closed or the agent dies. */
  events(): AsyncGenerator<SessionEvent>;
  /** The provider's id for this conversation, once it has said. */
  providerSessionId(): string | null;
}

/** A tool server (MCP over HTTP) on this computer, which the session may use beside the agent's own tools. */
export interface SessionTools {
  name: string;
  url: string;
  token: string;
}

/** What every agent needs to open one. */
export interface AgentSessionParams {
  /** Working directory — the vault's local folder. */
  cwd: string;
  /** Resume a prior conversation by its provider session id. */
  resume?: string;
  tools?: SessionTools;
}
