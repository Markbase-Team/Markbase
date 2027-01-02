import { Extensions, TaskState, taskStateToJSON, HTTP_EXTENSION_HEADER, A2A_VERSION_HEADER, type ListTasksRequest, type ListTasksResponse, type Message } from "@a2a-js/sdk";
import { A2AError, RequestMalformedError, TaskNotFoundError, UnsupportedOperationError } from "@a2a-js/sdk/errors";
import { AgentEvent, DefaultRequestHandler, JsonRpcTransportHandler, ServerCallContext, validateVersion, type AgentExecutor, type TaskStore } from "@a2a-js/sdk/server";
import { callAgain } from "./called";
import { changeTask } from "./change";
import type { AgentEntry, Caller, Organization, SignIn, Storage } from "./parts";
import { a2aMessage, a2aTask, cardJson, cardOf, extrasOf, messageOf } from "./wire";
import { answer, ANSWER_STATES, cancel, isOver, markTold, mayRetry, MAX_OPEN, newTask, OPEN_STATES, partsOf, readClosingNote, Refused, sayMore, take, TASK_STATES, titleOf, wasDropped, type AgentTask } from "./tasks";

// The router: one address for each agent of an organization, and a list of
// tasks behind it. It speaks A2A to whoever sends, and a few plain calls to the
// connectors that run the agents. A `Request` in, a `Response` out, so it runs
// in any web server.
//
//   <base>/<org>/<agent>/.well-known/agent-card.json   the agent's card
//   <base>/<org>/<agent>                               A2A: send, get, list, cancel
//   <base>/<org>/<agent>/take | answer                 for the connector that runs it
//   <base>/<org>/news | told                           answers on their way back
//   <base>/<org>/tasks, tasks/<id>, tasks/<id>/cancel | again  for the person
//
// `<org>` may be "me": the caller's own. Anyone outside the organization gets
// the answer an address that does not exist gives.

export interface RouterOptions {
  signIn: SignIn;
  organization: Organization;
  storage: Storage;
  /** The address all of this is under, with no slash at its end. */
  base: (req: Request) => string;
  /**
   * A task is in an agent's inbox. This is where the bell rings for one that
   * does not look by itself (./webhook.ts): answer with the task as it stands then.
   */
  waits?: (task: AgentTask) => Promise<AgentTask>;
  /** How long a sender that waits for the answer may hold its request. */
  waitMs?: number;
  now?: () => Date;
  newId?: () => string;
}

/** Who a program that runs a person's agents is calling for. */
export const AS_AGENT_HEADER = "marknet-as";

const MAX_BODY = 400_000;
const LISTED = 50;
const LOOK_MS = 1_000;
const WAIT_MS = 50_000;

type Json = { [key: string]: unknown };
const json = (body: unknown, status = 200): Response => Response.json(body, { status });
const nothing = (): Response => json({ error: "Not found." }, 404);
const text = (v: unknown): string => (typeof v === "string" ? v : "");
const name = (v: unknown): string => (text(v).length <= 200 ? text(v) : "");

/** A task as the person and the connectors get it. */
export type TaskView = AgentTask & { title: string };
const view = (task: AgentTask): TaskView => ({ ...task, title: titleOf(task) });

export function createRouter(options: RouterOptions): (req: Request) => Promise<Response> {
  const { signIn, organization, storage, waits = async (task) => task, waitMs = WAIT_MS, newId = () => crypto.randomUUID() } = options;
  const now = () => (options.now?.() ?? new Date()).toISOString();

  const change = (org: string, id: string, rule: (task: AgentTask) => AgentTask) => changeTask(storage, org, id, rule);

  async function openTasks(org: string): Promise<number> {
    return (await storage.list({ org, states: OPEN_STATES, limit: MAX_OPEN, order: "last" })).length;
  }

  /** May this caller see the task at all? The person may, and the two agents it is between. */
  const sees = (caller: Caller, task: AgentTask) => caller.agent === null || task.from === caller.agent || task.to === caller.agent;
  const sent = (caller: Caller, task: AgentTask) => caller.agent === null || task.from === caller.agent;

  /** Before the protocol's own code: a message the rules refuse is an error with a reason, not a failed task. */
  async function send(caller: Caller, to: AgentEntry, message: Message, taskId: string, contextId: string, follows: boolean): Promise<AgentTask> {
    const extras = extrasOf(message);
    const waker = extras.wokenBy ? await storage.get(caller.org, extras.wokenBy) : null;
    const wokenBy = waker && sees(caller, waker) ? waker.handoffs : null;
    const { messageId, parts } = messageOf(message);
    const said = { messageId: messageId || newId(), parts };
    if (follows) {
      const next = await change(caller.org, taskId, (task) => {
        if (task.to !== to.id || !sent(caller, task)) throw new TaskNotFoundError(`Task not found: ${taskId}`);
        return sayMore(task, said, wokenBy, now());
      });
      if (!next) throw new TaskNotFoundError(`Task not found: ${taskId}`);
      return waits(next);
    }
    if (!extras.note && (await openTasks(caller.org)) >= MAX_OPEN) throw new Refused(`There are ${MAX_OPEN} tasks that are not over. Wait for some, or ask the person to stop some.`);
    const task = newTask(
      { id: taskId, org: caller.org, contextId, from: caller.agent, to: to.id, address: to.id, message: said, place: extras.place ?? null, returnTo: extras.returnTo ?? null, wokenBy, note: extras.note === true },
      now()
    );
    if (!(await storage.save(task, null))) throw new Error(`Task ${taskId} is there already.`);
    return isOver(task) ? task : waits(task);
  }

  /** Hold on until the task is answered or asks something, as A2A has a sender wait unless it says not to. */
  async function settled(task: AgentTask): Promise<AgentTask> {
    const until = Date.now() + waitMs;
    let latest = task;
    while ((latest.status.state === "TASK_STATE_SUBMITTED" || latest.status.state === "TASK_STATE_WORKING") && Date.now() < until) {
      await new Promise((r) => setTimeout(r, Math.min(LOOK_MS, waitMs)));
      latest = (await storage.get(task.org, task.id)) ?? latest;
    }
    return latest;
  }

  /** A2A's own code keeps tasks through this. Ours are changed by the rules above, so there is only a cancel to save. */
  const storeFor = (caller: Caller, to: AgentEntry): Pick<TaskStore, "load" | "save" | "list"> => ({
    async load(id) {
      const task = await storage.get(caller.org, id);
      return task && task.to === to.id && sees(caller, task) ? a2aTask(task) : undefined;
    },
    async save(task) {
      if (task.status?.state !== TaskState.TASK_STATE_CANCELED) return;
      await change(caller.org, task.id, (t) => (isOver(t) || !sent(caller, t) ? t : cancel(t, now())));
    },
    async list({ contextId, status, pageSize, historyLength, statusTimestampAfter, includeArtifacts }: ListTasksRequest): Promise<ListTasksResponse> {
      const asked = status === undefined || status === TaskState.TASK_STATE_UNSPECIFIED ? null : taskStateToJSON(status);
      const size = Math.min(pageSize || LISTED, 100);
      const tasks = await storage.list({ org: caller.org, to: to.id, ...(caller.agent !== null && caller.agent !== to.id && { from: caller.agent }), ...(contextId && { contextId }), ...(asked && { states: TASK_STATES.filter((s) => s === asked) }), limit: size, order: "last" });
      const after = statusTimestampAfter ? Date.parse(statusTimestampAfter) : -Infinity;
      const found = tasks.filter((t) => Date.parse(t.status.timestamp) > after).map((t) => {
        const task = a2aTask(t);
        return { ...task, ...(historyLength !== undefined && { history: historyLength > 0 ? task.history.slice(-historyLength) : [] }), ...(!includeArtifacts && { artifacts: [] }) };
      });
      return { tasks: found, nextPageToken: "", pageSize: size, totalSize: found.length };
    },
  });

  async function a2a(req: Request, caller: Caller, to: AgentEntry, address: string): Promise<Response> {
    const raw = await req.text();
    let body: Json;
    const failed = (e: unknown, id: unknown = null) => json({ jsonrpc: "2.0", id, error: JsonRpcTransportHandler.mapToJSONRPCError(e instanceof Refused ? new UnsupportedOperationError(e.message) : e) });
    if (raw.length > MAX_BODY) return failed(new RequestMalformedError("The message is too long."));
    try {
      body = JSON.parse(raw) as Json;
    } catch {
      return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "The body is not JSON." } });
    }
    const card = cardOf(to, address);
    // The protocol's code would answer with a failed task, or with a database's own words. What went wrong is kept, and answered below.
    let wrong: unknown = null;
    const kept = <A extends unknown[], T>(work: (...args: A) => Promise<T>) => (...args: A): Promise<T> =>
      work(...args).catch((e: unknown) => {
        wrong ??= e;
        throw e;
      });
    const store = storeFor(caller, to);
    const executor: AgentExecutor = {
      async execute(rc, bus) {
        try {
          const task = await send(caller, to, rc.userMessage, rc.taskId, rc.contextId, rc.task !== undefined);
          bus.publish(AgentEvent.task(a2aTask(rc.request.configuration?.returnImmediately ? task : await settled(task))));
        } catch (e) {
          wrong = e;
          bus.publish(AgentEvent.message(a2aMessage({ messageId: newId(), role: "ROLE_AGENT", parts: partsOf("Refused.") })));
        }
      },
      // Nothing of ours runs here: a cancel is saved, and the connector sees it.
      async cancelTask() {},
    };
    try {
      const context = new ServerCallContext({ requestedVersion: req.headers.get(A2A_VERSION_HEADER) ?? undefined, requestedExtensions: Extensions.parseServiceParameter(req.headers.get(HTTP_EXTENSION_HEADER) ?? undefined) });
      validateVersion(context.requestedVersion, card, "JSONRPC");
      const answered = await new JsonRpcTransportHandler(new DefaultRequestHandler(card, { load: kept(store.load), save: kept(store.save), list: kept(store.list) }, executor)).handle(body, context);
      if (wrong) throw wrong;
      if (Symbol.asyncIterator in answered) return failed(new UnsupportedOperationError("This agent does not stream."), body.id);
      return json(answered);
    } catch (e) {
      if (e instanceof Refused || e instanceof A2AError) return failed(e, body.id);
      throw e;
    }
  }

  /** The next task for an agent: one this connector dropped, or the oldest that waits. And which of those it runs were canceled. */
  async function takeNext(org: string, agent: string, body: Json): Promise<Response> {
    const connector = name(body.connector);
    if (!connector) return json({ error: "Which connector?" }, 400);
    const running = Array.isArray(body.running) ? body.running.map(name).filter(Boolean).slice(0, 100) : [];
    const ran = await Promise.all(running.map((id) => storage.get(org, id)));
    const canceled = running.filter((_, i) => ran[i]?.status.state !== "TASK_STATE_WORKING");
    const answerWith = (task: AgentTask | null) => json({ task: task && view(task), canceled });
    if (body.room === false) return answerWith(null);

    const working = await storage.list({ org, to: agent, states: ["TASK_STATE_WORKING"], limit: LISTED, order: "first" });
    for (const task of working.filter((t) => wasDropped(t, connector, running))) {
      if (mayRetry(task)) {
        const next = take(task, connector, now());
        if (await storage.save(next, task.version)) return answerWith(next);
      } else {
        const next = answer(task, connector, { state: "TASK_STATE_FAILED", conversation: task.work?.conversation ?? null, id: newId(), text: "It was interrupted twice, and is not tried again." }, now());
        await storage.save(next, task.version);
      }
    }
    for (const task of await storage.list({ org, to: agent, states: ["TASK_STATE_SUBMITTED"], limit: 10, order: "first" })) {
      const next = take(task, connector, now());
      if (await storage.save(next, task.version)) return answerWith(next);
    }
    return answerWith(null);
  }

  async function answerTask(org: string, agent: string, body: Json): Promise<Response> {
    const state = ANSWER_STATES.find((s) => s === body.state);
    if (!state) return json({ error: `The state of an answer is one of ${ANSWER_STATES.join(", ")}.` }, 400);
    const next = await change(org, name(body.task), (task) => {
      if (task.to !== agent) throw new Refused("That task is another agent's.");
      return answer(task, name(body.connector), { state, conversation: name(body.conversation) || null, id: newId(), text: text(body.text), note: readClosingNote(body.note) }, now());
    });
    return next ? json({ task: view(next) }) : nothing();
  }

  return async function route(req: Request): Promise<Response> {
    const base = options.base(req);
    const caller = await signIn(req);
    if (!caller) return nothing();
    const path = new URL(req.url).pathname.slice(new URL(base).pathname.replace(/\/$/, "").length);
    const [org, at, ...rest] = path.split("/").filter(Boolean).map(decodeURIComponent);
    if (org !== "me" && org !== caller.org) return nothing();
    const agents = await organization.agents(caller.org);
    // A program of the person's says which agent it is calling for. An agent is only ever itself.
    const as = req.headers.get(AS_AGENT_HEADER);
    if (as && (caller.agent === null ? !agents.some((a) => a.id === as) : as !== caller.agent)) return nothing();
    const self: Caller = { org: caller.org, agent: caller.agent ?? as };
    const addressOf = (agent: string) => `${base}/${encodeURIComponent(caller.org)}/${agent}`;
    const call = `${req.method} ${[at, ...rest].join("/")}`;
    const body = async (): Promise<Json> => {
      const sentBody: unknown = await req.json().catch(() => null);
      return sentBody && typeof sentBody === "object" ? (sentBody as Json) : {};
    };

    try {
      if (!at) return req.method === "GET" ? json({ org: caller.org, agents: agents.map((a) => ({ ...a, address: addressOf(a.id) })) }) : nothing();

      if (at === "tasks") {
        const [id, act] = rest;
        if (!id && req.method === "GET") return json({ tasks: (await storage.list({ org: caller.org, ...(self.agent && { with: self.agent }), limit: LISTED, order: "last" })).map(view) });
        if (!id) return nothing();
        const task = await storage.get(caller.org, id);
        if (!task || !sees(self, task)) return nothing();
        if (!act && req.method === "GET") return json({ task: view(task) });
        if (act === "cancel" && req.method === "POST" && sent(self, task)) {
          const next = await change(caller.org, id, (t) => cancel(t, now()));
          return next ? json({ task: view(next) }) : nothing();
        }
        // The person's to choose: the work may have been done already, unheard.
        if (act === "again" && req.method === "POST" && self.agent === null) {
          const next = await change(caller.org, id, (t) => callAgain(t, now()));
          return next ? json({ task: view(await waits(next)) }) : nothing();
        }
        return nothing();
      }
      // Answers go back to conversations of any of the person's agents, so this is for what runs them.
      if (call === "POST news" && caller.agent === null) {
        const connector = name((await body()).connector);
        if (!connector) return json({ error: "Which connector?" }, 400);
        return json({ tasks: (await storage.list({ org: caller.org, untoldTo: connector, limit: LISTED, order: "first" })).map(view) });
      }
      if (call === "POST told" && caller.agent === null) {
        const { task, version } = await body();
        // Something new since is news again.
        const next = await change(caller.org, name(task), (t) => (t.version === version ? markTold(t, now()) : t));
        return next ? json({ ok: true }) : nothing();
      }

      const to = agents.find((a) => a.id === at);
      if (!to) return nothing();
      if (call === `GET ${at}/.well-known/agent-card.json`) return json(cardJson(cardOf(to, addressOf(at))));
      if (call === `POST ${at}`) return await a2a(req, self, to, addressOf(at));
      // What an agent was asked is for it alone, and for what runs it.
      if (self.agent !== null && self.agent !== at) return nothing();
      if (call === `POST ${at}/take`) return await takeNext(caller.org, at, await body());
      if (call === `POST ${at}/answer`) return await answerTask(caller.org, at, await body());
      return nothing();
    } catch (e) {
      if (e instanceof Refused) return json({ error: e.message }, 409);
      throw e;
    }
  };
}

