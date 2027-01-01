import { Message, Task, type AgentCard, AgentCard as Card } from "@a2a-js/sdk";
import type { AgentEntry } from "./parts";
import { Refused, type AgentTask, type Message as Ours, type Part, type ReturnTo } from "./tasks";

// The door to A2A (https://a2a-protocol.org, version 1.0): our tasks have its
// shapes already, and here they pass through its own kit.

/** What we add to an A2A message, under one key of its metadata. An agent that knows nothing of it can leave it out. */
export const EXTRAS = "marknet";
export interface Extras {
  place?: string;
  returnTo?: ReturnTo;
  /** The task that woke the sender. */
  wokenBy?: string;
  note?: boolean;
}

type Loose = { [key: string]: unknown };
const object = (v: unknown): Loose => (v && typeof v === "object" && !Array.isArray(v) ? (v as Loose) : {});
const string = (v: unknown, most = 200): string | undefined => (typeof v === "string" && v && v.length <= most ? v : undefined);

export function extrasOf(message: Message): Extras {
  const said = object(object(message.metadata)[EXTRAS]);
  const back = object(said.returnTo);
  const connector = string(back.connector);
  const conversation = string(back.conversation);
  return {
    place: string(said.place, 1_000),
    wokenBy: string(said.wokenBy),
    note: said.note === true,
    ...(connector && conversation && { returnTo: { connector, conversation } }),
  };
}

export const a2aMessage = (message: Omit<Ours, "sentAt">, at: { taskId?: string; contextId?: string } = {}, extras?: Extras): Message =>
  Message.fromJSON({ ...message, ...at, ...(extras && { metadata: { [EXTRAS]: extras } }) });

/** A message as we keep it. Files come as links: there is nowhere here to put their bytes. */
export function messageOf(message: Message): Pick<Ours, "messageId" | "parts"> {
  const { messageId, parts } = Message.toJSON(message) as { messageId: string; parts: (Part & { raw?: unknown })[] };
  if (parts.some((p) => p.raw !== undefined)) throw new Refused("A file cannot be sent as its bytes. Send a link to it.");
  return { messageId, parts };
}

/** What we add goes in the metadata, and a task is otherwise A2A's as it is. */
export function a2aTask({ id, contextId, status, history, artifacts, from, to, handoffs }: AgentTask): Task {
  const at = { taskId: id, contextId };
  const out = <T extends { sentAt: string }>({ sentAt, ...said }: T) => ({ ...said, metadata: { [EXTRAS]: { sentAt } } });
  return Task.fromJSON({
    id,
    contextId,
    status: { ...status, ...(status.message && { message: { ...out(status.message), ...at } }) },
    history: history.map((m) => ({ ...out(m), ...at })),
    artifacts: artifacts.map(out),
    metadata: { [EXTRAS]: { from, to, handoffs } },
  });
}

/** The card an address answers with, to whoever may use it. */
export function cardOf(agent: AgentEntry, address: string): AgentCard {
  return Card.fromJSON({
    name: agent.name,
    description: agent.description,
    version: "1",
    capabilities: { streaming: false, pushNotifications: false },
    defaultInputModes: ["text/plain"],
    defaultOutputModes: ["text/plain"],
    supportedInterfaces: [{ url: address, protocolBinding: "JSONRPC", protocolVersion: "1.0" }],
    securitySchemes: { key: { httpAuthSecurityScheme: { scheme: "Bearer" } } },
    securityRequirements: [{ schemes: { key: { list: [] } } }],
    skills: [{ id: "work", name: "Do a task", description: agent.description, tags: ["task"] }],
  });
}
export const cardJson = (card: AgentCard): unknown => Card.toJSON(card);
