import { answerCalled, notRung, open, ring, stillAt } from "./called";
import { changeTask } from "./change";
import type { Storage } from "./parts";
import { Refused, type AgentTask, type Answer } from "./tasks";

// The bell of an agent that runs on its maker's servers: a POST to its webhook
// that says a task is in its inbox, and nothing of what the task says. The
// answer to that POST is only that the bell rang. What the agent does next
// comes through its tools: it opens the task, and answers it.

export interface Webhook {
  url: string;
  key: string;
}

export interface RingOptions {
  storage: Storage;
  hook: Webhook;
  /** The agent, as the person knows it. */
  name: string;
  /** What the bell says: how to open the task. */
  message: string;
  fetch?: typeof fetch;
  now?: () => Date;
  newId?: () => string;
}

const RING_MS = 10_000;
const MAX_REASON = 300;

const hashOf = async (code: string): Promise<string> =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(code))), (b) => b.toString(16).padStart(2, "0")).join("");

/** Is this the code that the bell for this task carried? Then whoever brings it is the agent. */
export const rangWith = async (task: AgentTask, code: string): Promise<boolean> => !!code && task.work?.called?.bell === (await hashOf(code));

/** Why a webhook said no, in its own words when it has some. */
async function reasonOf(res: Response): Promise<string> {
  const said = (await res.json().catch(() => null)) as { error?: unknown; message?: unknown } | null;
  const words = [said?.error, said?.message].find((w) => typeof w === "string" && w.trim());
  return `${res.status}${typeof words === "string" ? `, ${words.trim().slice(0, MAX_REASON)}` : ""}`;
}

/** Ring for a task that waits. The task comes back as it stands then: sent, or failed when the bell did not ring. */
export async function ringFor(task: AgentTask, { storage, hook, name, message, now = () => new Date(), newId = () => crypto.randomUUID(), ...options }: RingOptions): Promise<AgentTask> {
  const at = () => now().toISOString();
  const code = `${newId()}${newId()}`.replaceAll("-", "");
  const rung = ring(task, await hashOf(code), at());
  // Someone else has just rung it, or the person stopped it.
  if (!(await storage.save(rung, task.version))) return (await storage.get(task.org, task.id)) ?? task;
  const failed = async (text: string, unsure: boolean) => (await changeTask(storage, task.org, task.id, (t) => notRung(t, { id: newId(), text, unsure }, at()))) ?? rung;
  let res: Response;
  try {
    res = await (options.fetch ?? fetch)(hook.url, {
      method: "POST",
      headers: { authorization: `Bearer ${hook.key}`, "content-type": "application/json" },
      body: JSON.stringify({ message, task: task.id, code }),
      redirect: "manual",
      signal: AbortSignal.timeout(RING_MS),
    });
  } catch {
    return failed(`${name} could not be reached. If it was told all the same, its answer arrives by itself. The person can choose Try again in the list of tasks.`, true);
  }
  if (res.ok) return rung;
  return failed(`${name} did not take the task: its webhook answered ${await reasonOf(res)}. The person can check its connection.`, res.status >= 500);
}

/** A run of the agent opens a task of its inbox. Null when there is none; throws `Refused` when the run is to stop. */
export const openTask = (storage: Storage, org: string, id: string, now = new Date()): Promise<AgentTask | null> => changeTask(storage, org, id, (t) => open(t, now.toISOString()));

export interface Report extends Omit<Answer, "conversation" | "state" | "id"> {
  /** The number it was given when it opened the task. */
  attempt: number;
  /** "working": no answer yet, it is still at it. */
  state: "working" | Answer["state"];
}

/** What it says about a task it opened. Null when there is no such task; throws `Refused` when it is to stop. */
export async function report(storage: Storage, org: string, id: string, { attempt, state, text, note }: Report, now = new Date()): Promise<AgentTask | null> {
  const at = now.toISOString();
  if (state === "working") return changeTask(storage, org, id, (t) => stillAt(t, attempt, at));
  if (!text.trim()) throw new Refused("`text` is empty. Put your whole answer there.");
  return changeTask(storage, org, id, (t) => answerCalled(t, attempt, { state, id: crypto.randomUUID(), text, note }, at));
}
