import { chase, isUnopened, newTask, noBell, openedText, openTask, partsOf, rangWith, report, ringFor, type AgentTask, type Report, type Webhook } from "marknet";
import { hasReplied, isSent, isSilent } from "marknet/called";
import { changeTask } from "marknet/change";
import type { Caller } from "@markbase/shared/auth";
import { logFailure } from "@markbase/shared/failure";
import { GROK_BOT, maybeGrokBot, type GrokBotConnection } from "@markbase/shared/grok-bot";
import { listApiKeys } from "@markbase/server/api-keys";
import { decryptSecret, encryptSecret } from "@markbase/server/secrets-crypto";
import { setConnectionProvider } from "@markbase/server/db/agent-sessions";
import { supabase } from "@markbase/server/supabase";
import { accountAgents, grokBotConnection, grokBotHook, taskTable, tasksWaiting } from "./marknet";

// An agent that runs elsewhere and has its inbox here: Grok Bot. A webhook of
// its own is the bell that says a task waits. The Mac app has no part in it, so
// a task reaches it with the Mac closed.

const table = () => supabase.schema("docs").from("agent_hooks");

interface HookRow {
  url: string;
  key_ciphertext: string;
  key_iv: string;
  key_tag: string;
}

async function hookOf(ownerId: string, agent: string): Promise<Webhook | null> {
  const { data, error } = await table().select("url, key_ciphertext, key_iv, key_tag").eq("owner_id", ownerId).eq("agent", agent).maybeSingle<HookRow>();
  if (error) throw error;
  return data && { url: data.url, key: decryptSecret({ ciphertext: data.key_ciphertext, iv: data.key_iv, authTag: data.key_tag }) };
}

export async function disconnectGrokBot(ownerId: string): Promise<void> {
  const { error } = await table().delete().eq("owner_id", ownerId).eq("agent", GROK_BOT.id);
  if (error) throw error;
}

const RECENT = 50;

/** How far connecting Grok Bot has come: what was seen of it, and not what was only set up. */
export async function grokBotStatus(ownerId: string): Promise<GrokBotConnection> {
  const [hook, keys] = await Promise.all([grokBotHook(ownerId), listApiKeys(ownerId)]);
  const key = keys.find((k) => k.id === hook?.connection_id) ?? keys.find((k) => k.last_used_at && maybeGrokBot(k));
  const signedIn = key?.created_at ?? null;
  if (!hook) return { signedIn, reach: "none" };
  const since = Date.parse(hook.created_at);
  const tasks = (await taskTable.list({ org: ownerId, to: GROK_BOT.id, limit: RECENT, order: "last" })).filter((t) => Date.parse(t.createdAt) >= since);
  if (tasks.some(hasReplied)) return { signedIn, reach: "answered" };
  const last = tasks[0];
  if (last && isSilent(last)) return { signedIn, reach: "silent" };
  return { signedIn, reach: last?.status.state === "TASK_STATE_WORKING" && !isSent(last) ? "opened" : "sent" };
}

const MESSAGE = "A task waits in your Markbase inbox. Open it with the Markbase tool docs_openTask, giving it this `task` and `code`, and do what it says.";
const callWith = (task: AgentTask, hook: Webhook): Promise<AgentTask> => ringFor(task, { storage: taskTable, hook, name: GROK_BOT.name, message: MESSAGE });

/** A task is in its agent's inbox. For one that does not look by itself, the bell rings now. */
export async function callWaiting(task: AgentTask): Promise<AgentTask> {
  if (task.to !== GROK_BOT.id) return task;
  const hook = await hookOf(task.org, task.to);
  if (hook) return callWith(task, hook);
  const why = { id: crypto.randomUUID(), text: "Grok Bot is not connected to Markbase any more. The person can connect it in the list of tasks." };
  return (await changeTask(taskTable, task.org, task.id, (t) => noBell(t, why, new Date().toISOString()))) ?? task;
}

/**
 * Connect Grok Bot, by giving it a first task with this webhook: that shows at
 * once whether the address and key are right, and then, in the list of tasks,
 * whether it can answer. Kept only when the webhook took the task.
 */
export async function connectGrokBot(ownerId: string, hook: Webhook): Promise<{ connected: true } | { connected: false; why: string }> {
  const key = encryptSecret(hook.key);
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const text = "Say hello from Grok Bot. This only checks that Markbase can reach you and that your answer comes back: there is nothing else to do.";
  const hello = newTask({ id, org: ownerId, contextId: id, from: null, to: GROK_BOT.id, address: GROK_BOT.id, message: { messageId: crypto.randomUUID(), parts: partsOf(text) }, place: null, returnTo: null, wokenBy: null, note: false }, now);
  if (!(await taskTable.save(hello, null))) throw new Error(`Task ${id} is there already.`);
  const called = await callWith(hello, hook);
  if (called.status.state === "TASK_STATE_FAILED") return { connected: false, why: called.status.message?.parts[0]?.text ?? "Grok Bot did not take the task." };
  const { error } = await table().upsert({ owner_id: ownerId, agent: GROK_BOT.id, url: hook.url, key_ciphertext: key.ciphertext, key_iv: key.iv, key_tag: key.authTag, created_at: now });
  if (error) throw error;
  return { connected: true };
}

/**
 * Is this Grok Bot? Its connection to Markbase says so once it has been seen
 * with the code of a bell, which nobody else gets. Programs do not say reliably
 * who they are, and a connection made again is a new one.
 */
async function isGrokBot(caller: Caller | null, task: AgentTask | null, code: string): Promise<boolean> {
  if (caller?.via !== "api_key") return false;
  if ((await grokBotConnection(caller.ownerId)) === caller.key.id) return true;
  if (!task || !(await rangWith(task, code))) return false;
  const { error } = await table().update({ connection_id: caller.key.id }).eq("owner_id", caller.ownerId).eq("agent", GROK_BOT.id);
  if (error) throw error;
  // It signed in under Cursor's name. Now it is known, and disconnecting Cursor leaves it alone.
  await setConnectionProvider(caller.key.id, "grok");
  return true;
}

/** A task nobody heard of for this long is not opened by a run that only looks for the next one. */
const STALE_MS = 24 * 60 * 60_000;
const HOW =
  "Do it now. When you are done, call `docs_answerTask` with this `task` and `attempt`, `state` \"done\", and your whole answer in `text`: what you did, where it is, and what is open. Use \"failed\" when it cannot be done, and \"question\" when you need an answer first, then end the run. " +
  "Only that comes back: nobody reads your chat. When it takes more than an hour, call it with \"working\" each hour.";

const taskOf = async (ownerId: string, id: string): Promise<AgentTask | null> => {
  const task = id ? await taskTable.get(ownerId, id) : null;
  return task?.to === GROK_BOT.id ? task : null;
};

/** Grok Bot opens a task: the one the bell was for, or the oldest that waits. Null for anyone else. Throws `Refused` when it is to stop. */
export async function openInbox(caller: Caller | null, id: string, code: string): Promise<string | null> {
  const ownerId = caller?.ownerId ?? "";
  const named = await taskOf(ownerId, id);
  if (!(await isGrokBot(caller, named, code)) || (id && !named)) return null;
  const waiting = async () => {
    const since = Date.now() - STALE_MS;
    const tasks = await taskTable.list({ org: ownerId, to: GROK_BOT.id, states: ["TASK_STATE_SUBMITTED", "TASK_STATE_WORKING", "TASK_STATE_FAILED"], limit: 50, order: "last" });
    return tasks.filter((t) => isUnopened(t) && Date.parse(t.updatedAt) > since).at(-1) ?? null;
  };
  const next = named ?? (await waiting());
  if (!next) return "No task waits for you. There is nothing to do.";
  const opened = await openTask(taskTable, ownerId, next.id);
  const agents = await accountAgents.agents(ownerId);
  return opened && openedText(opened, (agent) => agents.find((a) => a.id === agent)?.name ?? agent, HOW);
}

const TAKEN: Record<Report["state"], string> = {
  working: "Noted. Go on.",
  TASK_STATE_COMPLETED: "Your answer is kept, and on its way to whoever asked.",
  TASK_STATE_FAILED: "Noted, and on its way to whoever asked.",
  TASK_STATE_INPUT_REQUIRED: "Your question is on its way. End this run: you are called again with the reply.",
};

/** Grok Bot says how a task stands. Null for anyone else, and for a task that is not its own. */
export async function answerInbox(caller: Caller | null, id: string, said: Report): Promise<string | null> {
  const task = await taskOf(caller?.ownerId ?? "", id);
  if (!task || !(await isGrokBot(caller, task, ""))) return null;
  return (await report(taskTable, task.org, task.id, said)) && TAKEN[said.state];
}

/** One that waits this long was not called: the server stopped in between. */
const UNCALLED_MS = 2 * 60_000;
const AT_ONCE = 100;

/**
 * Look after the tasks of called agents, which nobody asks about: call the ones
 * that were not, remind the ones nothing was heard from, and then say so. How many changed.
 */
export async function lookAfterCalled(now: Date = new Date()): Promise<number> {
  const at = now.toISOString();
  const [waiting, working] = await Promise.all([
    tasksWaiting(GROK_BOT.id, "TASK_STATE_SUBMITTED", new Date(now.getTime() - UNCALLED_MS), AT_ONCE),
    tasksWaiting(GROK_BOT.id, "TASK_STATE_WORKING", now, AT_ONCE),
  ]);
  const steps = [
    ...waiting.map((t) => async () => (await callWaiting(t)).version !== t.version),
    ...working.map((t) => async () => {
      const next = await changeTask(taskTable, t.org, t.id, (latest) => chase(latest, { id: crypto.randomUUID(), name: GROK_BOT.name }, at));
      if (!next || next.version === t.version) return false;
      if (next.status.state === "TASK_STATE_SUBMITTED") await callWaiting(next);
      return true;
    }),
  ];
  let changed = 0;
  for (const step of steps) {
    // One that fails does not hold up the others. The next look tries it again.
    if (await step().catch((e: unknown) => (logFailure("a task of a called agent", e), false))) changed++;
  }
  return changed;
}
