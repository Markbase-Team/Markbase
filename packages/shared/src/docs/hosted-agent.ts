// Markbase's Claude: the agent Markbase runs for an account that has none of
// its own at hand. On the website it does what Claude Code does in the Mac app,
// in the same panel (AgentPort in packages/features/docs/src/ui/ports.tsx): it
// writes a new account's first document and changes it when asked.
//
// Each account gets a few requests, once. After those the panel offers to
// connect an agent of the person's own. Here is what the server and the page
// both need: the numbers, the sentences, and what the answer's stream holds.

/** What it is called, beside its edits and above its panel. The label its edits are credited with has the same words. */
export const HOSTED_AGENT_OWNER = "Markbase";
export const HOSTED_AGENT_NAME = `${HOSTED_AGENT_OWNER}'s Claude`;

/** Requests an account gets, once. */
export const HOSTED_REQUESTS = 10;

/** What an account has of it. */
export interface HostedAllowance {
  used: number;
  limit: number;
  /**
   * Why there is no next request. `used`: they made them all. `busy`: everyone
   * together reached what Markbase spends on this in a day, so tomorrow there
   * are more. Null: there is one.
   */
  closed: "used" | "busy" | null;
}

/** A model it can work with, as the service its models run in lists them: the first is the one it works with unless they choose. */
export interface HostedModel {
  id: string;
  name: string;
  /** The company whose model it is, which is sent what they ask and what the agent reads. */
  maker: string;
  /** Dollars for a million tokens. */
  price: { input: number; output: number };
}

/** The answer to one request, a JSON object on each line. */
export type HostedEvent =
  /** The conversation it is in. The first line. */
  | { type: "chat"; id: string }
  | { type: "text"; text: string }
  /** A tool's call begins; its input follows in pieces of JSON, and then whole. */
  | { type: "tool"; id: string; name: string }
  | { type: "tool-input"; id: string; delta: string }
  | { type: "tool-call"; id: string; name: string; input: Record<string, unknown> }
  | { type: "tool-result"; id: string; refused: boolean }
  /** Something to say about the answer, such as that it was cut short. */
  | { type: "notice"; text: string }
  | { type: "ping" }
  /** The last line. `error`: it failed, and this is what to tell the person. */
  | { type: "end"; error: string | null; allowance: HostedAllowance };

/** What a request answers with when it cannot start. */
export interface HostedRefusal {
  error: string;
  allowance?: HostedAllowance;
}

export const HOSTED_SAYS = {
  used: `You've used up your free requests. Connect your own agent to go on: your documents stay as they are.`,
  busy: `${HOSTED_AGENT_NAME} is taking a break until tomorrow. Connect your own agent to go on now.`,
  running: `${HOSTED_AGENT_NAME} is still working on your last request. Wait for it to finish, or stop it.`,
  failed: `${HOSTED_AGENT_NAME} couldn't answer just now. Try again in a moment.`,
  declined: `${HOSTED_AGENT_NAME} can't help with that one. Try asking for something else.`,
  heavy: "That is more than one free request can read. Try fewer or shorter files, or connect your own agent.",
  model: "That model isn't available right now. Choose another one.",
  short: "That was as much as one request can do. Ask again to go on from here.",
} as const;

/** A file as the page sends it with a request. The note in the prompt says what is what. */
export interface HostedFile {
  mediaType: string;
  /** Base64. */
  data: string;
}

/** What its model can be shown. */
export const HOSTED_FILE_TYPES: readonly string[] = ["image/jpeg", "image/png", "image/gif", "image/webp", "application/pdf"];

/** All the files of a request, in bytes. The host refuses a request over 4.5 MB, and base64 adds a third. */
export const HOSTED_FILE_BYTES = 3 * 1024 * 1024;

/** The longest message it is sent, in characters. A pasted page fits; a book does not. */
export const HOSTED_MESSAGE_LIMIT = 60_000;
