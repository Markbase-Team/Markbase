import type { Storage } from "./parts";
import type { AgentTask } from "./tasks";

const SAVE_TRIES = 5;

/** Change a task by a rule. Someone else's change in between is read first, and the rule asked again. */
export async function changeTask(storage: Storage, org: string, id: string, rule: (task: AgentTask) => AgentTask): Promise<AgentTask | null> {
  for (let i = 0; i < SAVE_TRIES; i++) {
    const task = await storage.get(org, id);
    if (!task) return null;
    const next = rule(task);
    if (next === task || (await storage.save(next, task.version))) return next;
  }
  throw new Error(`Task ${id} kept changing.`);
}
