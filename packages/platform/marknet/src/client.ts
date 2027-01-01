import { TaskState } from "@a2a-js/sdk";
import { ClientFactory, DefaultAgentCardResolver, JsonRpcTransportFactory } from "@a2a-js/sdk/client";
import type { AgentEntry } from "./parts";
import { AS_AGENT_HEADER, type TaskView } from "./router";
import { partsOf, type Answer, type TaskLink } from "./tasks";
import { a2aMessage, type Extras } from "./wire";

// Calling a router: A2A for what agents send each other, and the plain calls
// for what runs them.

export interface ClientOptions {
  /** The router's base, with no slash at its end. */
  url: string;
  /** Signs each request: adds the key. */
  fetch: typeof fetch;
}

/** The router answered, and it was no. */
export class RouterError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
  }
}

export interface Outgoing {
  from: string;
  to: string;
  text: string;
  links: TaskLink[];
  /** Go on with a task whose agent asked something. */
  task?: string;
  /** Go on from a task that is over. */
  contextId?: string;
  extras: Extras;
}

const TIMEOUT_MS = 30_000;

export class NetworkClient {
  constructor(private readonly options: ClientOptions) {}

  private async call<T>(path: string, body?: unknown, as?: string): Promise<T> {
    const res = await this.options.fetch(`${this.options.url}/me${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { ...(body !== undefined && { "content-type": "application/json" }), ...(as && { [AS_AGENT_HEADER]: as }) },
      ...(body !== undefined && { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const answer = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
    if (!res.ok || !answer) throw new RouterError(answer?.error ?? `The network answered ${res.status}.`, res.status);
    return answer;
  }

  agents = async (): Promise<(AgentEntry & { address: string })[]> => (await this.call<{ agents: (AgentEntry & { address: string })[] }>("")).agents;
  tasks = async (as?: string): Promise<TaskView[]> => (await this.call<{ tasks: TaskView[] }>("/tasks", undefined, as)).tasks;
  task = async (id: string, as?: string): Promise<TaskView> => (await this.call<{ task: TaskView }>(`/tasks/${encodeURIComponent(id)}`, undefined, as)).task;
  cancel = async (id: string): Promise<TaskView> => (await this.call<{ task: TaskView }>(`/tasks/${encodeURIComponent(id)}/cancel`, {})).task;
  take = (agent: string, body: { connector: string; running: string[]; room: boolean }) => this.call<{ task: TaskView | null; canceled: string[] }>(`/${agent}/take`, body);
  answer = (agent: string, body: { connector: string; task: string; state: Answer["state"]; text: string; conversation: string | null; note?: Answer["note"] }) => this.call<{ task: TaskView }>(`/${agent}/answer`, body);
  news = async (connector: string): Promise<TaskView[]> => (await this.call<{ tasks: TaskView[] }>("/news", { connector })).tasks;
  told = (task: TaskView) => this.call<{ ok: true }>("/told", { task: task.id, version: task.version });

  /** Send a message to an agent's address, as any A2A client would: read its card, then send. The task's id comes back. */
  async send({ from, to, text, links, task, contextId, extras }: Outgoing): Promise<string> {
    const as: typeof fetch = (url, init) => {
      const headers = new Headers(init?.headers);
      headers.set(AS_AGENT_HEADER, from);
      return this.options.fetch(url, { ...init, headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
    };
    const factory = new ClientFactory({ transports: [new JsonRpcTransportFactory({ fetchImpl: as })], cardResolver: new DefaultAgentCardResolver({ fetchImpl: as }) });
    const client = await factory.createFromUrl(`${this.options.url}/me/${to}/`);
    const message = a2aMessage({ messageId: crypto.randomUUID(), role: "ROLE_USER", parts: partsOf(text, links) }, { ...(task && { taskId: task }), ...(contextId && { contextId }) }, extras);
    const made = await client.sendMessage({ tenant: "", metadata: undefined, message, configuration: { acceptedOutputModes: [], taskPushNotificationConfig: undefined, returnImmediately: true } });
    if (!("status" in made) || made.status?.state === TaskState.TASK_STATE_REJECTED) throw new Error("It was not taken as a task.");
    return made.id;
  }
}
