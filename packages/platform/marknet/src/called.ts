import { answer, changed, isOver, Refused, stateName, take, type AgentTask, type Answer } from "./tasks";

// The rules for an agent that runs on its maker's servers and is started by a
// webhook (./webhook.ts). Its tasks wait in its inbox like any other agent's:
// the webhook is the bell that says there is one. That the bell was heard is
// known only from what the agent does next: it opens the task, and answers it.
// Pure, and safe to import from a page.

export interface Called {
  /** The code the bell carried, as its hash: whoever brings it back is the agent. */
  bell: string;
  /** The run that opened it last, by its number: what an earlier one says does not count any more. */
  attempt: number;
  /** When the agent last said something about it: it opened it, or is still at it. Null until then. */
  heard: string | null;
  /** When it was last heard of before the bell rang again. */
  earlier: string | null;
  /** The bell rang once more by itself, after nothing was heard. */
  reminded: boolean;
  /** Nothing was heard for too long. It can still be opened and answered. */
  silent: boolean;
  /** The bell is to ring again, for the same thing. */
  again: boolean;
}

const BELL = "webhook";
/** How long to wait for it to open the task, and then for its answer or for word that it is still at it. */
export const OPEN_MS = 15 * 60_000;
export const ANSWER_MS = 2 * 60 * 60_000;

const calledOf = (task: AgentTask): Called | undefined => task.work?.called;
const withCalled = (task: AgentTask, called: Called): AgentTask["work"] => ({ connector: BELL, conversation: null, tries: 1, ...task.work, called });
const working = (now: string) => ({ state: "TASK_STATE_WORKING" as const, timestamp: now });

export const isSilent = (task: AgentTask): boolean => task.status.state === "TASK_STATE_FAILED" && calledOf(task)?.silent === true;
/** The bell rang, and the agent has not opened it. */
export const isSent = (task: AgentTask): boolean => task.status.state === "TASK_STATE_WORKING" && calledOf(task)?.heard === null;
/** It said something back: an answer, a question, or that it cannot do it. */
export const hasReplied = (task: AgentTask): boolean => ["TASK_STATE_COMPLETED", "TASK_STATE_INPUT_REQUIRED", "TASK_STATE_FAILED"].includes(task.status.state) && !isSilent(task) && !!calledOf(task)?.heard;
/** It failed, or was not heard of: the bell can ring again. */
export const canCallAgain = (task: AgentTask): boolean => task.status.state === "TASK_STATE_FAILED" && !!calledOf(task);
/** It is in the inbox, and no run of the agent has it. */
export const isUnopened = (task: AgentTask): boolean => task.status.state === "TASK_STATE_SUBMITTED" || isSent(task) || isSilent(task);

/** The bell is about to ring, with this code. */
export function ring(task: AgentTask, bell: string, now: string): AgentTask {
  const was = calledOf(task);
  const next = take(task, BELL, now);
  const before = was?.again ? was : null;
  return { ...next, work: withCalled(next, { bell, attempt: before?.attempt ?? (was ? was.attempt + 1 : 0), heard: null, earlier: before?.earlier ?? null, reminded: before?.reminded ?? false, silent: false, again: false }) };
}

const waitAgain = (task: AgentTask, was: Called, reminded: boolean, now: string): AgentTask =>
  changed(task, { status: { state: "TASK_STATE_SUBMITTED", timestamp: now }, told: true, work: withCalled(task, { ...was, heard: null, earlier: was.heard ?? was.earlier, reminded, silent: false, again: true }) }, now);

/** The person has the bell ring again. */
export function callAgain(task: AgentTask, now: string): AgentTask {
  const was = calledOf(task);
  if (!was || !canCallAgain(task)) throw new Refused("Only a task that a called agent did not finish can be tried again.");
  return waitAgain(task, was, false, now);
}

/** It can be worked on: it is not over, and does not wait for its sender. */
function going(task: AgentTask): Called {
  const called = calledOf(task);
  if (isOver(task) && !isSilent(task)) throw new Refused(`This task is ${stateName(task.status.state)} already. Stop here: there is nothing more to do for it.`);
  if (task.status.state === "TASK_STATE_INPUT_REQUIRED") throw new Refused("This task waits for whoever sent it. Stop here: you are called again when they have answered.");
  return called ?? { bell: "", attempt: 0, heard: null, earlier: null, reminded: false, silent: false, again: false };
}

/** A run of the agent opens it. Two runs do not both go on with one task. */
export function open(task: AgentTask, now: string): AgentTask {
  const called = going(task);
  if (!isUnopened(task)) throw new Refused(`This task was opened already, and was last heard of at ${called.heard}. Unless that was this very run, stop here and leave it to the other one.`);
  return changed(task, { status: working(now), told: true, work: withCalled(task, { ...called, attempt: called.attempt + 1, heard: now, earlier: called.heard ?? called.earlier, silent: false }) }, now);
}

/** The task, for the run that opened it last. One before it may still have been at work when the bell rang again. */
function mine(task: AgentTask, attempt: number): Called {
  const called = going(task);
  if (called.attempt !== attempt) throw new Refused("Another run has this task now, so this answer was not taken. Stop here. Was `attempt` left out? It is the number you were given when you opened the task.");
  return called;
}

/** It is still at it. */
export const stillAt = (task: AgentTask, attempt: number, now: string): AgentTask => changed(task, { status: working(now), told: true, work: withCalled(task, { ...mine(task, attempt), heard: now, silent: false }) }, now);

/** It answers, asks or fails. */
export function answerCalled(task: AgentTask, attempt: number, given: Omit<Answer, "conversation">, now: string): AgentTask {
  const at = { ...task, status: working(now), work: withCalled(task, { ...mine(task, attempt), silent: false }) };
  return answer(at, at.work!.connector, { ...given, conversation: null }, now);
}

/** The bell did not ring. `unsure`: it may have, all the same. */
export function notRung(task: AgentTask, { id, text, unsure }: { id: string; text: string; unsure: boolean }, now: string): AgentTask {
  const called = calledOf(task);
  if (!called || !isSent(task)) return task;
  return answer({ ...task, work: withCalled(task, { ...called, silent: unsure }) }, BELL, { state: "TASK_STATE_FAILED", id, text, conversation: null }, now);
}

/** There is no bell to ring. */
export const noBell = (task: AgentTask, { id, text }: { id: string; text: string }, now: string): AgentTask =>
  task.status.state === "TASK_STATE_SUBMITTED" ? { ...notRung(ring(task, "", now), { id, text, unsure: false }, now), version: task.version + 1 } : task;

/**
 * Look at a task of a called agent. The first time it is late, it waits for the
 * bell to ring once more, and the second time it is given up on. The task as it
 * is when there is still time.
 */
export function chase(task: AgentTask, { id, name }: { id: string; name: string }, now: string): AgentTask {
  const called = calledOf(task);
  if (!called || task.status.state !== "TASK_STATE_WORKING") return task;
  if (Date.parse(now) - Date.parse(called.heard ?? task.status.timestamp) < (called.heard ? ANSWER_MS : OPEN_MS)) return task;
  if (!called.reminded) return waitAgain(task, called, true, now);
  const text = `${name} ${called.heard || called.earlier ? "began, and has not answered" : "was told, and has not opened the task"}, also after a reminder. It may still do it, and its answer then arrives by itself. Do not send this task again: the person can look in ${name}, and choose Try again in the list of tasks.`;
  return answer({ ...task, work: withCalled(task, { ...called, silent: true }) }, BELL, { state: "TASK_STATE_FAILED", id, text, conversation: null }, now);
}
