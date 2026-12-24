import { agentProblem, DREAM_WORK_PATH, type DreamAnswer, type DreamQuestion, type DreamReply, type DreamWork, type DreamWorkAsk, type LocalAgent } from "@markbase/shared/agents";
import { fetchWithTimeout, TRANSFER_TIMEOUT_MS } from "@markbase/shared/timeout-fetch";
import { syncHeaders } from "../vault/sync-headers";
import type { SyncNudges } from "../vault/sync-nudges";
import { localAgents, type LocalAgents } from "./local-agents";
import { AgentError } from "./program";

// Does the work of a dream on this computer. When a vault's dream was started
// on one of its agents, the server has questions waiting; this takes them,
// puts each to the agent, and sends the answers back. The desktop app and
// `markbase start` each run one.
//
// Nothing waits most of the time, and an ask costs a request, so it asks when
// nudged, now and then to say which agents are here, and often only while a
// dream is going.

export interface DreamHelperOptions {
  appUrl: string;
  /** The machine's key, read when it is needed: it can change while the app runs. */
  apiKey: () => string | null;
  nudges: Pick<SyncNudges, "onNudge" | "onConnection" | "connected">;
  log?: (message: string) => void;
  agents?: LocalAgents;
  /** Milliseconds between asks: with no dream, the same while no nudge would arrive, with one, and on an instance that has none. */
  every?: { idle: number; deaf: number; active: number; unavailable: number };
}

export interface DreamHelper {
  stop(): void;
}

/** Questions answered at a time. More would only wait on the same plan. */
const AT_ONCE = 2;
/** Times an answer that does not follow the schema is asked for again. */
const RETRIES = 2;
/** Failures in a row before the dream is told the agent is no use. */
const GIVE_UP_AFTER = 3;
const EVERY = { idle: 10 * 60_000, deaf: 60_000, active: 3000, unavailable: 6 * 60 * 60_000 };
/** While every hand is busy: only to say the questions are still held. The server gives one out again after two minutes. */
const HOLD_EVERY_MS = 30_000;

/** The server's answer to a request that failed. */
class Refused extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function startDreamHelper(options: DreamHelperOptions): DreamHelper {
  const agents = options.agents ?? localAgents();
  const every = options.every ?? EVERY;
  const log = options.log ?? (() => {});
  const stopping = new AbortController();
  const held = new Map<string, DreamQuestion>();
  let found: LocalAgent[] | null = null;
  let foundAt = 0;
  /** Does the server know what was found? */
  let reported = false;
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let asking = false;
  let again = false;

  async function post<T>(path: string, body: DreamWorkAsk | DreamAnswer): Promise<T> {
    const key = options.apiKey();
    if (!key) throw new Refused(401, "Signed out.");
    const res = await fetchWithTimeout(`${options.appUrl.replace(/\/+$/, "")}${path}`, {
      method: "POST",
      headers: syncHeaders(key, { "content-type": "application/json" }),
      body: JSON.stringify(body),
      timeoutMs: TRANSFER_TIMEOUT_MS,
      signal: stopping.signal,
    });
    const answer = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (!res.ok) throw new Refused(res.status, answer.error ?? `answered ${res.status}`);
    return answer;
  }

  /** Send an answer. The reason when the server says it does not follow the schema; an answer nobody waits for is dropped. */
  async function send(question: DreamQuestion, reply: DreamReply): Promise<string | null> {
    try {
      await post(`${DREAM_WORK_PATH}/${question.id}`, { vault: question.vault, ...reply });
      return null;
    } catch (e) {
      if (e instanceof Refused && e.status === 422) return e.message;
      if (e instanceof Refused && e.status === 404) return null;
      throw e;
    }
  }

  async function answer(question: DreamQuestion): Promise<void> {
    let prompt = question.prompt;
    for (let tries = 0; ; tries++) {
      const wrong = await send(question, { answer: await agents.ask(question.agent, { ...question, prompt }, stopping.signal) });
      if (!wrong) return;
      if (tries === RETRIES) throw new AgentError("The agent's answers did not follow what was asked for.");
      prompt = `${question.prompt}\n\nYour last answer could not be used. ${wrong} Answer again, in full.`;
    }
  }

  async function work(question: DreamQuestion): Promise<void> {
    try {
      await answer(question);
      failures = 0;
    } catch (e) {
      if (stopping.signal.aborted) return;
      // Not the agent's doing: the question is given out again when it is no longer held.
      if (!(e instanceof AgentError)) throw e;
      failures++;
      log(`dream: ${e.message}`);
      // Signed out, or gone: the rest would fail the same way.
      const now = (await look()).find((a) => a.agent === question.agent);
      const problem = now && agentProblem(now);
      const stop = Boolean(problem) || failures >= GIVE_UP_AFTER;
      await send(question, { error: problem ? `${problem}. Then start the dream again.` : e.message, stop });
      if (stop) failures = 0;
    }
  }

  function next(ms: number, fresh: boolean): void {
    if (timer) clearTimeout(timer);
    timer = stopping.signal.aborted ? null : setTimeout(() => void ask(fresh), ms);
  }

  /** Look for the agents again. Told to the server with the next ask. */
  async function look(): Promise<LocalAgent[]> {
    found = await agents.find();
    foundAt = Date.now();
    reported = false;
    return found;
  }

  /** Ask for work. `fresh`: look for the agents again first, since one may have been signed in or installed. */
  async function ask(fresh: boolean): Promise<void> {
    if (stopping.signal.aborted) return;
    if (asking) {
      again ||= fresh;
      return;
    }
    asking = true;
    let wait = every.idle;
    try {
      if (options.apiKey()) {
        // Now and then in the middle of a dream too, so the server knows this computer is still on.
        const telling = fresh || !found || Date.now() - foundAt >= every.idle ? await look() : found;
        const got = await post<DreamWork>(DREAM_WORK_PATH, { agents: telling, fresh: !reported, holding: [...held.values()].map(({ id, vault }) => ({ id, vault })), take: Math.max(0, AT_ONCE - held.size) });
        reported = found === telling;
        for (const question of got.questions) {
          held.set(question.id, question);
          void work(question)
            .catch((e: Error) => log(`dream: ${e.message}`))
            .finally(() => {
              held.delete(question.id);
              next(0, false);
            });
        }
        wait = got.active ? (held.size < AT_ONCE ? every.active : HOLD_EVERY_MS) : got.available ? (options.nudges.connected ? every.idle : every.deaf) : every.unavailable;
      }
    } catch (e) {
      if (!stopping.signal.aborted) log(`dream: could not ask for work: ${(e as Error).message}`);
      // Questions in hand must stay held; otherwise there is no hurry.
      if (held.size) wait = HOLD_EVERY_MS;
    } finally {
      asking = false;
    }
    if (again) {
      again = false;
      void ask(true);
    } else next(wait, false);
  }

  const forget = [
    options.nudges.onNudge((kind) => kind === "agents" && void ask(true)),
    options.nudges.onConnection((connected) => connected && void ask(true)),
  ];
  void ask(true);
  return {
    stop() {
      stopping.abort();
      if (timer) clearTimeout(timer);
      for (const off of forget) off();
    },
  };
}
