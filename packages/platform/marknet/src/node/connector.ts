import { NetworkClient, RouterError, type ClientOptions } from "../client";
import { newsPrompt, taskPrompt } from "../prompts";
import type { TaskView } from "../router";
import { isOver, type Answer, type ClosingNote } from "../tasks";
import type { ToolCaller, ToolHooks } from "../tools";
import { ToolServer, type ToolAccess } from "./tool-server";

// The connector runs on the computer where the agents are. It asks the router
// for what waits, starts the agent a task is for, sends the answer back, and
// brings answers to the conversations that wait for them. Only a task or its
// answer wakes an agent.

/** Starting an agent on a task, or going on with one. */
export interface RunRequest {
  agent: string;
  task: TaskView;
  prompt: string;
  /** The conversation to go on in; null for a new one. */
  resume: string | null;
  tools: ToolAccess;
  /** The task was canceled: so must the agent be. */
  signal: AbortSignal;
}
export interface RunResult {
  /** The last thing it said, which is its answer. */
  said: string;
  conversation: string | null;
  /** It ended without finishing, and why. */
  failed?: string;
}

/** An answer on its way to the conversation that asked. */
export interface Delivery {
  conversation: string;
  task: TaskView;
  prompt: string;
}

/** What starts the agents and holds their conversations: an app, or the command line (./cli-host.ts). */
export interface AgentHost {
  run(request: RunRequest): Promise<RunResult>;
  /** "later" when it is busy, and is asked again; "gone" when the conversation is not there any more. */
  deliver(delivery: Delivery): Promise<"delivered" | "later" | "gone">;
}

/** A conversation a person has with an agent, which may use the network. */
export interface Conversation {
  tools: ToolAccess;
  /** The person said something: agents may hand on again. */
  personSpoke(): void;
  /** An answer was brought to it. */
  wokenBy(task: string): void;
  close(): void;
}

export interface ConnectorOptions extends ClientOptions {
  /** This computer, always the same: the answers to what it sent come back here. */
  id: string;
  /** The agents it can start. */
  agents: readonly string[];
  host: AgentHost;
  /** Tools of your own that the agents get beside these. */
  own?: ToolHooks["own"];
  log?: (message: string) => void;
  /** Something about the tasks changed here. */
  onChange?: () => void;
  pollMs?: number;
}

const POLL_MS = 15_000;
/** How often to ask again where there is no network for this account. */
const OFF_MS = 10 * 60_000;
/** Tasks one agent works on at once. */
const AT_ONCE = 2;
const ANSWER_TRIES = 6;
const ANSWER_WAIT_MS = 2_000;

/** A task being done here. Its agent's conversation is `task:<id>` in what it sends on. */
interface Job {
  stop: AbortController;
  question: string | null;
  /** The note it left to close the task with. */
  note: ClosingNote | null;
  /** Tasks it sent and has no answer to. While there are some, its turn ending is not its answer. */
  waitsFor: Set<string>;
  news: TaskView[];
  wake: (() => void) | null;
  /** Its agent is at work, not waiting for another. */
  active: boolean;
}
const JOB = "task:";

export class Connector {
  readonly client: NetworkClient;
  private readonly tools: ToolServer;
  private readonly jobs = new Map<string, Job & { agent: string }>();
  private readonly delivering = new Set<string>();
  private known: { id: string; name: string; description: string }[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private ticking: Promise<void> | null = null;
  private again = false;
  private stopped = true;
  private on = false;
  /** The router said no: there is no network for this account. */
  private refused = false;
  private trouble = "";

  constructor(private readonly options: ConnectorOptions) {
    this.client = new NetworkClient(options);
    this.tools = new ToolServer({
      connector: options.id,
      client: this.client,
      own: options.own,
      // Asked each time: the person may have connected one since.
      agents: () => this.learn().catch((e: unknown) => {
        if (this.known.length > 0) return this.known;
        throw e;
      }),
      sent: (caller, task) => {
        if (caller.doing) this.jobs.get(caller.doing)?.waitsFor.add(task);
        this.changed();
        this.poke();
      },
      asks: (task, question) => {
        const job = this.jobs.get(task);
        if (job) job.question = question;
      },
      closes: (task, note) => {
        const job = this.jobs.get(task);
        if (job) job.note = note;
      },
    });
  }

  /** Whether the network is there for this account, as the router last said. */
  get available(): boolean {
    return this.on;
  }

  /** Begin, and settle once the router has been asked the first time. */
  async start(): Promise<void> {
    await this.tools.start();
    this.stopped = false;
    await this.tick();
  }

  /** Stop. What is being done is left as it is, and taken up again at the next start. */
  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    for (const job of this.jobs.values()) job.stop.abort();
    this.tools.stop();
  }

  /** Look now: something was sent, or a conversation is free again. */
  poke(): void {
    void this.tick();
  }

  /** Let a person's conversation use the network. `id` is asked when it sends, since a new one has no name yet. */
  conversation(agent: string, place: string | null, id: () => string | null): Conversation {
    let wokenBy: string | null = null;
    const access = this.tools.open((): ToolCaller => ({ agent, place, conversation: id(), wokenBy, doing: null }));
    return {
      tools: access,
      personSpoke: () => void (wokenBy = null),
      wokenBy: (task) => void (wokenBy = task),
      close: access.close,
    };
  }

  private changed(): void {
    this.options.onChange?.();
  }

  private async learn(): Promise<Connector["known"]> {
    return (this.known = await this.client.agents());
  }

  /** One look at a time. One asked for during it is made right after. */
  private async tick(): Promise<void> {
    if (this.stopped) return;
    if (this.ticking) {
      this.again = true;
      return this.ticking;
    }
    if (this.timer) clearTimeout(this.timer);
    this.ticking = this.look()
      .then(
        () => {
          this.on = true;
          this.refused = false;
          this.trouble = "";
        },
        (e: unknown) => {
          this.refused = e instanceof RouterError && (e.status === 404 || e.status === 401);
          if (this.refused) this.on = false;
          const said = e instanceof Error ? e.message : String(e);
          if (!this.refused && said !== this.trouble) this.options.log?.(`could not reach the router: ${said}`);
          this.trouble = said;
        }
      )
      .finally(() => {
        this.ticking = null;
        if (this.stopped) return;
        if (this.again) {
          this.again = false;
          void this.tick();
        } else this.timer = setTimeout(() => void this.tick(), this.refused ? OFF_MS : (this.options.pollMs ?? POLL_MS));
      });
    return this.ticking;
  }

  private async look(): Promise<void> {
    if (this.known.length === 0) await this.learn();
    for (const agent of this.options.agents) {
      for (;;) {
        const mine = [...this.jobs].filter(([, job]) => job.agent === agent);
        const room = mine.filter(([, job]) => job.active).length < AT_ONCE;
        const { task, canceled } = await this.client.take(agent, { connector: this.options.id, running: mine.map(([id]) => id), room });
        for (const id of canceled) this.jobs.get(id)?.stop.abort();
        if (!task || this.stopped) break;
        void this.work(agent, task);
      }
    }
    for (const task of await this.client.news(this.options.id)) await this.bring(task);
  }

  /** Bring an answer back. One that cannot be brought now is news again at the next look. */
  private async bring(task: TaskView): Promise<void> {
    const conversation = task.returnTo?.conversation ?? "";
    if (this.delivering.has(task.id)) return;
    this.delivering.add(task.id);
    const settle = async () => {
      await this.client.told(task);
      this.changed();
    };
    try {
      if (conversation.startsWith(JOB)) {
        const job = this.jobs.get(conversation.slice(JOB.length));
        // Before it is given the answer, which it may act on at once. Without it, its agent finds the answer with `read`.
        await settle();
        job?.news.push(task);
        job?.wake?.();
        this.delivering.delete(task.id);
      } else if (task.status.state === "TASK_STATE_CANCELED") {
        // The person canceled it, and knows: that wakes nobody.
        await settle();
        this.delivering.delete(task.id);
      } else {
        // Not waited for: an agent may take minutes over what it is told.
        void this.options.host
          .deliver({ conversation, task, prompt: newsPrompt(task, this.nameOf) })
          .then((how) => (how === "later" ? undefined : settle()))
          .catch((e: unknown) => this.options.log?.(`the answer to ${task.id} could not be brought back: ${e instanceof Error ? e.message : String(e)}`))
          .finally(() => this.delivering.delete(task.id));
      }
    } catch (e) {
      this.delivering.delete(task.id);
      throw e;
    }
  }

  private readonly nameOf = (agent: string): string => this.known.find((a) => a.id === agent)?.name ?? agent;

  private async work(agent: string, task: TaskView): Promise<void> {
    const job: Job & { agent: string } = { agent, stop: new AbortController(), question: null, note: null, waitsFor: new Set(), news: [], wake: null, active: true };
    this.jobs.set(task.id, job);
    this.changed();
    const tools = this.tools.open((): ToolCaller => ({ agent, place: task.place, conversation: `${JOB}${task.id}`, wokenBy: task.id, doing: task.id }));
    const answer = async (state: Answer["state"], text: string, conversation: string | null) => {
      // Stopped meanwhile, or the connector closes: there is no answer to give.
      for (let tries = 1; !job.stop.signal.aborted; tries++) {
        try {
          await this.client.answer(agent, { connector: this.options.id, task: task.id, state, text, conversation, note: job.note });
          return;
        } catch (e) {
          // The router has its reasons, such as a task that was canceled. Work that is done is not lost to a lost connection.
          if (e instanceof RouterError && e.status < 500) return this.options.log?.(`the answer to ${task.id} was not taken: ${e.message}`);
          if (tries === ANSWER_TRIES) throw e;
          await new Promise((r) => setTimeout(r, tries * ANSWER_WAIT_MS));
        }
      }
    };
    let conversation = task.work?.conversation ?? null;
    try {
      let prompt = taskPrompt(task, this.nameOf);
      for (;;) {
        const result = await this.options.host.run({ agent, task, prompt, resume: conversation, tools, signal: job.stop.signal });
        conversation = result.conversation ?? conversation;
        if (result.failed) {
          await answer("TASK_STATE_FAILED", result.failed, conversation);
          break;
        }
        if (job.question) {
          await answer("TASK_STATE_INPUT_REQUIRED", job.question, conversation);
          break;
        }
        const news = await this.nextNews(job);
        if (!news) {
          await answer("TASK_STATE_COMPLETED", result.said, conversation);
          break;
        }
        prompt = newsPrompt(news, this.nameOf);
      }
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      this.options.log?.(`task ${task.id} (${agent}) failed: ${why}`);
      await answer("TASK_STATE_FAILED", why, conversation).catch((again: unknown) => this.options.log?.(`and its failure could not be told: ${again instanceof Error ? again.message : String(again)}`));
    } finally {
      tools.close();
      this.jobs.delete(task.id);
      this.changed();
      this.poke();
    }
  }

  /** The next thing another agent says to this job, or null when it waits for none (or was stopped). */
  private async nextNews(job: Job): Promise<TaskView | null> {
    if (job.news.length === 0 && job.waitsFor.size > 0 && !job.stop.signal.aborted) {
      job.active = false;
      this.poke();
      await new Promise<void>((resolve) => {
        job.wake = resolve;
        job.stop.signal.addEventListener("abort", () => resolve(), { once: true });
      });
      job.wake = null;
      job.active = true;
    }
    if (job.stop.signal.aborted) return null;
    const news = job.news.shift() ?? null;
    if (news && isOver(news)) job.waitsFor.delete(news.id);
    return news;
  }
}
