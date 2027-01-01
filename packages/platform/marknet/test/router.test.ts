import { TaskState } from "@a2a-js/sdk";
import { ClientFactory, DefaultAgentCardResolver, JsonRpcTransportFactory } from "@a2a-js/sdk/client";
import { describe, expect, it } from "vitest";
import { NetworkClient } from "../src/client";
import { allSaid, HANDOFF_LIMIT, linksOf, MAX_OPEN, partsOf, textOf } from "../src/tasks";
import { a2aMessage } from "../src/wire";
import { network } from "./support";

const HERE = { connector: "mac", conversation: "c1" };
const send = (client: NetworkClient, more: Partial<Parameters<NetworkClient["send"]>[0]> = {}) =>
  client.send({ from: "claude", to: "codex", text: "Review the plan", links: [], extras: { returnTo: HERE, place: "vault-1" }, ...more });

/** A plain A2A client, as anyone would write one. */
const plain = (fetchImpl: typeof fetch, address: string) =>
  new ClientFactory({ transports: [new JsonRpcTransportFactory({ fetchImpl })], cardResolver: new DefaultAgentCardResolver({ fetchImpl }) }).createFromUrl(address);

describe("a task, there and back", () => {
  it("is taken by the agent it is for, answered, and news to whoever sent it", async () => {
    const net = network();
    const client = new NetworkClient({ url: net.url, fetch: net.as("home:") });
    const id = await send(client, { links: [{ url: "https://docs.test/plan", title: "Plan", quote: "We ship in May" }] });

    const { task } = await client.take("codex", { connector: "mac", running: [], room: true });
    expect(task).toMatchObject({ id, from: "claude", to: "codex", address: "codex", status: { state: "TASK_STATE_WORKING" }, place: "vault-1", returnTo: HERE, handoffs: 0, title: "Review the plan" });
    expect(linksOf(task!.history[0].parts)).toEqual([{ url: "https://docs.test/plan", title: "Plan", quote: "We ship in May" }]);
    expect(await client.news("mac")).toEqual([]);

    await client.answer("codex", { connector: "mac", task: id, state: "TASK_STATE_COMPLETED", text: "It holds.", conversation: "t9" });
    expect(await client.news("another computer")).toEqual([]);
    const [news] = await client.news("mac");
    expect(news).toMatchObject({ id, status: { state: "TASK_STATE_COMPLETED" }, told: false });
    expect(news.artifacts).toMatchObject([{ parts: [{ text: "It holds." }] }]);
    await client.told(news);
    expect(await client.news("mac")).toEqual([]);
  });

  it("is taken once, however many connectors ask", async () => {
    const net = network();
    const client = new NetworkClient({ url: net.url, fetch: net.as("home:") });
    await send(client);
    const taken = await Promise.all(Array.from({ length: 6 }, (_, i) => client.take("codex", { connector: `mac-${i}`, running: [], room: true })));
    expect(taken.filter((t) => t.task)).toHaveLength(1);
  });

  it("goes back and forth as one task when its agent asks something", async () => {
    const net = network();
    const client = new NetworkClient({ url: net.url, fetch: net.as("home:") });
    const id = await send(client);
    await client.take("codex", { connector: "mac", running: [], room: true });
    await expect(send(client, { task: id, text: "and hurry" })).rejects.toThrow(/being worked on/);
    await client.answer("codex", { connector: "mac", task: id, state: "TASK_STATE_INPUT_REQUIRED", text: "Which plan?", conversation: "t9" });
    expect((await client.news("mac"))[0]).toMatchObject({ id, status: { state: "TASK_STATE_INPUT_REQUIRED" } });
    expect(await send(client, { task: id, text: "The May one" })).toBe(id);
    expect(await client.news("mac")).toEqual([]);
    const { task } = await client.take("codex", { connector: "mac", running: [], room: true });
    expect(task).toMatchObject({ id, work: { conversation: "t9" } });
    expect(task!.history.map((m) => textOf(m.parts))).toEqual(["Review the plan", "Which plan?", "The May one"]);
  });

  it("does not carry a conversation to a computer that does not have it", async () => {
    const net = network();
    const client = new NetworkClient({ url: net.url, fetch: net.as("home:") });
    const id = await send(client);
    await client.take("codex", { connector: "mac", running: [], room: true });
    await client.answer("codex", { connector: "mac", task: id, state: "TASK_STATE_INPUT_REQUIRED", text: "Which?", conversation: "t9" });
    await send(client, { task: id, text: "That" });
    expect((await client.take("codex", { connector: "other", running: [], room: true })).task!.work).toMatchObject({ connector: "other", conversation: null });
  });

  it("is begun again once when its connector was closed in the middle, and then given up", async () => {
    const net = network();
    const client = new NetworkClient({ url: net.url, fetch: net.as("home:") });
    const id = await send(client);
    const take = (running: string[]) => client.take("codex", { connector: "mac", running, room: true });
    await take([]);
    expect((await take([id])).task).toBeNull();
    expect((await take([])).task).toMatchObject({ id, work: { tries: 2 } });
    expect((await take([])).task).toBeNull();
    expect((await client.task(id)).status.state).toBe("TASK_STATE_FAILED");
  });

  it("is over as it is sent when it is a note, and wakes nobody", async () => {
    const net = network();
    const client = new NetworkClient({ url: net.url, fetch: net.as("home:") });
    const id = await send(client, { extras: { note: true, returnTo: HERE } });
    expect((await client.take("codex", { connector: "mac", running: [], room: true })).task).toBeNull();
    expect(await client.news("mac")).toEqual([]);
    expect((await client.task(id, "codex")).status.state).toBe("TASK_STATE_COMPLETED");
  });
});

describe("limits", () => {
  it(`stops after ${HANDOFF_LIMIT} handoffs with no person in between`, async () => {
    const net = network();
    const client = new NetworkClient({ url: net.url, fetch: net.as("home:") });
    let wokenBy = await send(client);
    for (let i = 0; i < HANDOFF_LIMIT; i++) {
      const [from, to] = i % 2 ? ["claude", "codex"] : ["codex", "claude"];
      wokenBy = await send(client, { from, to, extras: { wokenBy } });
    }
    expect((await client.task(wokenBy)).handoffs).toBe(HANDOFF_LIMIT);
    await expect(send(client, { extras: { wokenBy } })).rejects.toThrow(/ask whether to go on/);
    // A person said something: it begins at none again.
    expect((await client.task(await send(client))).handoffs).toBe(0);
  });

  it("holds so many open tasks and no more", async () => {
    const net = network();
    const client = new NetworkClient({ url: net.url, fetch: net.as("home:") });
    for (let i = 0; i < MAX_OPEN; i++) await send(client);
    await expect(send(client)).rejects.toThrow(/not over/);
  });

  it("refuses an empty message, and one to itself", async () => {
    const net = network();
    const client = new NetworkClient({ url: net.url, fetch: net.as("home:") });
    await expect(send(client, { text: " " })).rejects.toThrow(/no text/);
    await expect(send(client, { to: "claude" })).rejects.toThrow(/itself/);
  });
});

describe("stopping", () => {
  it("ends the task, tells the connector that runs it, and takes no answer after", async () => {
    const net = network();
    const client = new NetworkClient({ url: net.url, fetch: net.as("home:") });
    const id = await send(client);
    await client.take("codex", { connector: "mac", running: [], room: true });
    expect((await client.cancel(id)).status.state).toBe("TASK_STATE_CANCELED");
    expect((await client.take("codex", { connector: "mac", running: [id], room: false })).canceled).toEqual([id]);
    await expect(client.answer("codex", { connector: "mac", task: id, state: "TASK_STATE_COMPLETED", text: "x", conversation: null })).rejects.toThrow(/canceled/);
    await expect(client.cancel(id)).rejects.toThrow(/over already/);
  });
});

describe("the record of a task", () => {
  it("keeps everything said in it, by whom and when, also when it is canceled", async () => {
    const net = network();
    const client = new NetworkClient({ url: net.url, fetch: net.as("home:") });
    const id = await send(client, { links: [{ url: "https://docs.test/plan" }] });
    for (const [question, reply] of [["Which plan?", "May"], ["Whose?", null]] as const) {
      await client.take("codex", { connector: "mac", running: [], room: true });
      await client.answer("codex", { connector: "mac", task: id, state: "TASK_STATE_INPUT_REQUIRED", text: question, conversation: "t9" });
      if (reply) await send(client, { task: id, text: reply });
    }
    const said = allSaid(await client.cancel(id));
    expect(said.map((m) => `${m.role.slice(5)} ${textOf(m.parts)}`)).toEqual(["USER Review the plan", "AGENT Which plan?", "USER May", "AGENT Whose?"]);
    expect(linksOf(said[0].parts)).toEqual([{ url: "https://docs.test/plan" }]);
    expect(said.every((m) => !Number.isNaN(Date.parse(m.sentAt)))).toBe(true);
  });
});

describe("any A2A client", () => {
  const say = (text: string, more: { taskId?: string; contextId?: string } = {}) => a2aMessage({ messageId: crypto.randomUUID(), role: "ROLE_USER", parts: partsOf(text) }, more);
  const asked = (message: ReturnType<typeof say>, returnImmediately: boolean) => ({ tenant: "", metadata: undefined, message, configuration: { acceptedOutputModes: [], taskPushNotificationConfig: undefined, returnImmediately } });

  it("finds the card, sends, waits for the answer, lists and cancels", async () => {
    const net = network({ waitMs: 5_000 });
    const run = new NetworkClient({ url: net.url, fetch: net.as("home:") });
    const client = await plain(net.as("home:claude"), `${net.url}/home/codex/`);
    const sending = client.sendMessage(asked(say("Count to three"), false));
    await expect.poll(async () => (await run.tasks()).length).toBe(1);
    const { task } = await run.take("codex", { connector: "mac", running: [], room: true });
    await run.answer("codex", { connector: "mac", task: task!.id, state: "TASK_STATE_COMPLETED", text: "1 2 3", conversation: null });
    const done = await sending;
    if (!("status" in done)) throw new Error("not a task");
    expect(done.status?.state).toBe(TaskState.TASK_STATE_COMPLETED);
    expect(done.artifacts[0].parts[0].content).toEqual({ $case: "text", value: "1 2 3" });

    await expect(client.sendMessage(asked(say("more", { taskId: done.id }), true))).rejects.toThrow(/terminal/);
    const next = await client.sendMessage(asked(say("Go on", { contextId: done.contextId }), true));
    if (!("status" in next)) throw new Error("not a task");
    expect(next.contextId).toBe(done.contextId);
    const list = await client.listTasks({ tenant: "", contextId: done.contextId, status: TaskState.TASK_STATE_UNSPECIFIED, pageSize: 10, pageToken: "", historyLength: 0, statusTimestampAfter: undefined, includeArtifacts: false });
    expect(list.tasks.map((t) => t.id).sort()).toEqual([done.id, next.id].sort());
    const canceled = await client.cancelTask({ tenant: "", id: next.id, metadata: undefined });
    expect(canceled.status?.state).toBe(TaskState.TASK_STATE_CANCELED);
    expect((await run.task(next.id)).status.state).toBe("TASK_STATE_CANCELED");
  });
});

describe("who may", () => {
  const ask = (net: ReturnType<typeof network>, key: string, method: string, path: string, headers = {}) =>
    net.as(key)(`${net.url}${path}`, { method, headers, ...(method === "POST" && { body: "{}" }) }).then(async (r) => [r.status, await r.text()] as const);

  it("answers anyone outside the organization as if nothing were there", async () => {
    const net = network();
    const id = await send(new NetworkClient({ url: net.url, fetch: net.as("home:") }));
    const gone = await ask(net, "", "GET", "/home/nobody/.well-known/agent-card.json");
    expect(gone[0]).toBe(404);
    for (const key of ["", "next-door:", "next-door:claude"])
      for (const [method, path] of [["GET", "/home"], ["GET", "/home/codex/.well-known/agent-card.json"], ["POST", "/home/codex"], ["POST", "/home/codex/take"], ["POST", "/home/news"], ["GET", "/home/tasks"], ["GET", `/home/tasks/${id}`], ["POST", `/home/tasks/${id}/cancel`], ["GET", `/me/tasks/${id}`]])
        expect(await ask(net, key, method, path), `${key} ${method} ${path}`).toEqual(gone);
  });

  it("keeps an agent to what is its own", async () => {
    const net = network();
    const id = await send(new NetworkClient({ url: net.url, fetch: net.as("home:") }), { from: "claude", to: "codex" });
    // The sender may read and stop it; it may not take it, answer it or fetch the answers of others.
    expect((await ask(net, "home:claude", "GET", `/home/tasks/${id}`))[0]).toBe(200);
    for (const path of ["/home/codex/take", "/home/codex/answer", "/home/news", "/home/told"]) expect((await ask(net, "home:claude", "POST", path))[0], path).toBe(404);
    // Nor may it say that it is another.
    expect((await ask(net, "home:claude", "GET", "/home/tasks", { "marknet-as": "codex" }))[0]).toBe(404);
    // Who does the task may not stop it as if it had sent it.
    expect((await ask(net, "home:codex", "POST", `/home/tasks/${id}/cancel`))[0]).toBe(404);
  });
});
