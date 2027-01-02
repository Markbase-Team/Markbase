import { afterEach, describe, expect, it } from "vitest";
import { NetworkClient } from "../src/client";
import { Connector, type ConnectorOptions, type AgentHost, type Delivery, type RunRequest, type RunResult } from "../src/node/connector";
import type { ToolAccess } from "../src/node/tool-server";
import { readWake } from "../src/prompts";
import { closingNote, lastAnswer, textOf } from "../src/tasks";
import { network } from "./support";

const open: Connector[] = [];
afterEach(() => {
  for (const c of open.splice(0)) c.stop();
});

/** Use a tool the way an agent's program does. */
async function use(tools: ToolAccess, name: string, args: object): Promise<string> {
  const res = await fetch(tools.url, {
    method: "POST",
    headers: { authorization: `Bearer ${tools.token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const { result } = (await res.json()) as { result: { content: { text: string }[]; isError: boolean } };
  return `${result.isError ? "ERROR " : ""}${result.content[0].text}`;
}

async function connect(net: ReturnType<typeof network>, host: Partial<AgentHost>, id = "mac", own?: ConnectorOptions["own"]) {
  const delivered: Delivery[] = [];
  const c = new Connector({
    url: net.url,
    fetch: net.as("home:"),
    id,
    agents: ["claude", "codex"],
    pollMs: 20,
    own,
    host: {
      run: async () => ({ said: "ok", conversation: "r1" }),
      deliver: async (d) => {
        delivered.push(d);
        return "delivered";
      },
      ...host,
    },
  });
  open.push(c);
  await c.start();
  return { c, delivered };
}

describe("the connector", () => {
  it("gives the agents the program's own tools beside these, and says what went wrong in one", async () => {
    const tool = { name: "weather", title: "Weather", description: "Look outside", inputSchema: { type: "object" as const, properties: {} }, annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false } };
    const call = async (name: string, input: { [key: string]: unknown }) => {
      if (!input.place) throw new Error("Say where.");
      return `${name}: rain in ${String(input.place)}`;
    };
    const { c } = await connect(network(), {}, "mac", { tools: [tool], call });
    const { tools } = c.conversation("claude", null, () => "chat");
    expect(await use(tools, "weather", { place: "Oslo" })).toBe("weather: rain in Oslo");
    expect(await use(tools, "weather", {})).toBe("ERROR Say where.");
  });

  it("runs the agent a task is for, and brings the answer to the conversation that asked", async () => {
    const net = network();
    const runs: RunRequest[] = [];
    const { c, delivered } = await connect(net, {
      run: async (r) => {
        runs.push(r);
        return { said: "Two holes.", conversation: "codex-1" };
      },
    });
    expect(c.available).toBe(true);
    const chat = c.conversation("claude", "vault-1", () => "chat-7");
    expect(await use(chat.tools, "send", { to: "codex", text: "Review it", links: [{ url: "https://d.test/plan" }] })).toMatch(/^Sent to Codex\. Task .* end your turn/);
    await expect.poll(() => delivered.length).toBe(1);
    expect(runs[0]).toMatchObject({ agent: "codex", resume: null, task: { place: "vault-1" } });
    expect(readWake(runs[0].prompt)).toEqual({ headline: "Claude gave you a task", body: "Review it\n\nLinks:\n- https://d.test/plan" });
    expect(delivered[0].conversation).toBe("chat-7");
    expect(readWake(delivered[0].prompt)).toEqual({ headline: "Codex answered", body: "Two holes." });
    // Once.
    await new Promise((r) => setTimeout(r, 80));
    expect(delivered).toHaveLength(1);
  });

  it("keeps the note an agent closes its task with, and brings what was decided back with the answer", async () => {
    const net = network();
    const { c, delivered } = await connect(net, {
      run: async (r) => {
        expect(await use(r.tools, "closing_note", {})).toMatch(/^ERROR The note says nothing/);
        expect(await use(r.tools, "closing_note", { result: "Moved.", decisions: [{ decision: "Ship on May 10", why: "the beta ends then" }], used: ["Plan.md"], open: "not a list" })).toMatch(/^Kept/);
        return { said: "The plan says May 10 now.", conversation: "codex-1" };
      },
    });
    const chat = c.conversation("claude", null, () => "chat");
    await use(chat.tools, "send", { to: "codex", text: "Fix the plan" });
    await expect.poll(() => delivered.length).toBe(1);
    const { task, prompt } = delivered[0];
    expect(closingNote(task)).toEqual({ result: "Moved.", decisions: [{ decision: "Ship on May 10", why: "the beta ends then" }], used: ["Plan.md"], open: [] });
    expect(readWake(prompt)?.body).toBe("The plan says May 10 now.\n\n**Decided**\n- Ship on May 10 (the beta ends then)\n\n**Went by**\n- Plan.md");
    expect(textOf(lastAnswer(task)!)).toBe("The plan says May 10 now.");
    expect(await use(chat.tools, "read", { task: task.id })).toContain("Closing note:\nMoved.");
    // Only for whoever does a task.
    expect(await use(chat.tools, "closing_note", { result: "x" })).toMatch(/^ERROR Nobody gave you a task/);
  });

  it("does what was sent while it was closed", async () => {
    const net = network();
    const client = new NetworkClient({ url: net.url, fetch: net.as("home:") });
    const id = await client.send({ from: "claude", to: "codex", text: "Later", links: [], extras: { returnTo: { connector: "mac", conversation: "chat-1" } } });
    const { delivered } = await connect(net, {});
    await expect.poll(() => delivered[0]?.task.id).toBe(id);
  });

  it("asks again when the conversation is busy", async () => {
    const net = network();
    let asked = 0;
    const { c } = await connect(net, { deliver: async () => (++asked < 3 ? "later" : "delivered") });
    await use(c.conversation("claude", null, () => "x").tools, "send", { to: "codex", text: "Go" });
    await expect.poll(() => asked).toBe(3);
  });

  it("carries a question back, and goes on in the same conversation with the reply", async () => {
    const net = network();
    const runs: RunRequest[] = [];
    const { c, delivered } = await connect(net, {
      run: async (r): Promise<RunResult> => {
        runs.push(r);
        if (runs.length === 1) {
          expect(await use(r.tools, "send", { question: true, text: "Which one?" })).toMatch(/End it now/);
          return { said: "I asked.", conversation: "codex-1" };
        }
        return { said: "Done with May.", conversation: "codex-1" };
      },
    });
    const chat = c.conversation("claude", null, () => "chat");
    await use(chat.tools, "send", { to: "codex", text: "Fix the plan" });
    await expect.poll(() => delivered.length).toBe(1);
    expect(readWake(delivered[0].prompt)).toEqual({ headline: "Codex has a question", body: "Which one?" });
    expect(await use(chat.tools, "send", { task: delivered[0].task.id, text: "May" })).toMatch(/^Said to Codex/);
    await expect.poll(() => delivered.length).toBe(2);
    expect(runs[1]).toMatchObject({ resume: "codex-1" });
    expect(readWake(runs[1].prompt)).toEqual({ headline: "Claude answered your question", body: "May" });
    expect(readWake(delivered[1].prompt)?.body).toBe("Done with May.");
  });

  it("waits for what a task handed on, before its answer goes back", async () => {
    const net = network();
    const { c, delivered } = await connect(net, {
      run: async (r): Promise<RunResult> => {
        if (r.agent === "claude") return { said: "42", conversation: "claude-1" };
        if (r.resume) return { said: `It is ${readWake(r.prompt)!.body}`, conversation: "codex-1" };
        await use(r.tools, "send", { to: "claude", text: "What is it?" });
        return { said: "I asked Claude.", conversation: "codex-1" };
      },
    });
    await use(c.conversation("claude", null, () => "chat").tools, "send", { to: "codex", text: "Find out" });
    await expect.poll(() => delivered.length).toBe(1);
    expect(readWake(delivered[0].prompt)?.body).toBe("It is 42");
    expect((await c.client.tasks()).map((t) => t.handoffs).sort()).toEqual([0, 1]);
  });

  it("stops the agent when its task is stopped, and wakes nobody for it", async () => {
    const net = network();
    let signal: AbortSignal | undefined;
    const { c, delivered } = await connect(net, {
      run: (r) =>
        new Promise((resolve) => {
          signal = r.signal;
          r.signal.addEventListener("abort", () => resolve({ said: "half", conversation: null }));
        }),
    });
    await use(c.conversation("claude", null, () => "chat").tools, "send", { to: "codex", text: "Long" });
    await expect.poll(() => signal).toBeDefined();
    const [{ id }] = await c.client.tasks();
    await c.client.cancel(id);
    await expect.poll(() => signal!.aborted).toBe(true);
    await expect.poll(async () => (await c.client.task(id)).told).toBe(true);
    expect((await c.client.task(id)).status.state).toBe("TASK_STATE_CANCELED");
    expect(delivered).toEqual([]);
  });

  it("tells the sender when the agent could not be run", async () => {
    const net = network();
    const { c, delivered } = await connect(net, {
      run: async () => {
        throw new Error("Codex is not installed.");
      },
    });
    await use(c.conversation("claude", null, () => "chat").tools, "send", { to: "codex", text: "Go" });
    await expect.poll(() => delivered.length).toBe(1);
    expect(readWake(delivered[0].prompt)).toEqual({ headline: "Codex could not finish", body: "Codex is not installed.", failed: "Codex" });
  });

  it("counts handoffs across answers until the person says something", async () => {
    const net = network();
    const { c } = await connect(net, {});
    const chat = c.conversation("claude", null, () => "chat");
    const id = /Task (\S+)\./.exec(await use(chat.tools, "send", { to: "codex", text: "1" }))![1];
    chat.wokenBy(id);
    const next = /Task (\S+)\./.exec(await use(chat.tools, "send", { to: "codex", text: "2" }))![1];
    expect((await c.client.task(next)).handoffs).toBe(1);
    chat.personSpoke();
    const fresh = /Task (\S+)\./.exec(await use(chat.tools, "send", { to: "codex", text: "3" }))![1];
    expect((await c.client.task(fresh)).handoffs).toBe(0);
  });

  it("lets in only the conversations it opened, and says what is wrong to an agent", async () => {
    const net = network();
    const { c } = await connect(net, {});
    const chat = c.conversation("claude", null, () => "chat");
    expect((await fetch(chat.tools.url, { method: "POST", body: "{}" })).status).toBe(401);
    expect(await use(chat.tools, "send", { to: "grok", text: "Hi" })).toBe("ERROR There is no agent `grok` here.");
    expect(await use(chat.tools, "send", { question: true, text: "Hm?" })).toMatch(/^ERROR Nobody gave you a task/);
    expect(await use(chat.tools, "read", {})).toMatch(/no tasks/);
    chat.close();
    expect((await fetch(chat.tools.url, { method: "POST", headers: { authorization: `Bearer ${chat.tools.token}` }, body: "{}" })).status).toBe(401);
  });

  it("is off where there is no network for the account", async () => {
    const net = network();
    const c = new Connector({ url: net.url, fetch: net.as(""), id: "mac", agents: ["codex"], host: { run: async () => ({ said: "", conversation: null }), deliver: async () => "gone" } });
    open.push(c);
    await c.start();
    expect(c.available).toBe(false);
  });
});
