import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AgentSession, ChatAgent, SessionEvent, SessionTools } from "@markbase/agent";
import { createRouter } from "marknet";
import { NetworkClient } from "marknet/client";
import { serve } from "marknet/node/serve";
import { sqliteStorage } from "marknet/node/sqlite-storage";
import { Marknet, withFiles, type PanelChat } from "../src/marknet";

// The Mac app's side of Marknet, against a real router: starting the agent a
// task is for, and bringing the answer into the conversation that asked.

const DOC = "0b9f6a52-7d53-4f2f-8d0e-2a7f5a1d9c11";
const AGENTS = ["claude", "codex", "grok"].map((id) => ({ id, name: id[0].toUpperCase() + id.slice(1), description: "here" }));

interface Opened {
  agent: ChatAgent;
  resume?: string;
  tools?: SessionTools;
  asked: string[];
  closed: boolean;
}
let opened: Opened[];
let panels: PanelChat[];
let grown: string[];
let net: { url: string; close: () => void };
let marknet: Marknet;
let client: NetworkClient;

/** An agent that says the same thing to whatever it is asked. */
function agentSaying(held: Opened, says: string): AgentSession {
  let wake: () => void = () => {};
  const asked = new Promise<void>((r) => (wake = r));
  return {
    send: (prompt) => void (held.asked.push(prompt), wake()),
    async *events(): AsyncGenerator<SessionEvent> {
      await asked;
      yield { kind: "chunk", chunk: { type: "text", content: "Let me look." } };
      yield { kind: "chunk", chunk: { type: "tool_use", id: "1", name: "Read", input: {} } };
      yield { kind: "chunk", chunk: { type: "text", content: says } };
      yield { kind: "turn-end" };
    },
    interrupt: async () => {},
    close: () => void (held.closed = true),
    providerSessionId: () => held.resume ?? `${held.agent}-1`,
  };
}

beforeEach(async () => {
  [opened, panels, grown] = [[], [], []];
  // This test's own: what the one before still had under way when it ended is not written here.
  const [openedHere, grownHere] = [opened, grown];
  const router = createRouter({
    signIn: async (req) => (req.headers.get("authorization") === "Bearer key" ? { org: "home", agent: null } : null),
    organization: { agents: async () => AGENTS },
    storage: sqliteStorage(":memory:"),
    base: (req) => `${new URL(req.url).origin}/api/v1/network`,
  });
  const server = await serve(router, { port: 0 });
  net = { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => void server.close() };
  marknet = new Marknet({
    appUrl: net.url,
    readApiKey: () => "key",
    id: "mac",
    dirOf: (vault) => (vault === "v1" || vault === null ? "/vault" : null),
    fileOf: (doc) => (doc === DOC ? "/vault/Plan.md" : null),
    unable: async () => null,
    open: async (agent, { resume, tools }) => {
      const held: Opened = { agent, resume, tools, asked: [], closed: false };
      openedHere.push(held);
      return agentSaying(held, agent === "codex" ? "The dates clash." : "Codex says they clash.");
    },
    panels: () => panels,
    grown: (id) => void grownHere.push(id),
    log: () => {},
  });
  await marknet.start();
  client = new NetworkClient({ url: `${net.url}/api/v1/network`, fetch: (url, init) => fetch(url, { ...init, headers: { ...Object.fromEntries(new Headers(init?.headers)), authorization: "Bearer key" } }) });
});
afterEach(() => {
  marknet.stop();
  net.close();
});

const send = (place = "v1", text = "Check the plan") =>
  client.send({ from: "claude", to: "codex", text, links: [{ url: `${net.url}/dashboard/documents/${DOC}` }], extras: { place, returnTo: { connector: "mac", conversation: "chat-7" } } }).then((id) => (marknet.poke(), id));

describe("a task for an agent on this Mac", () => {
  it("is done in its vault, with the linked document at hand, and answered with what it says last", async () => {
    const id = await send();
    await expect.poll(async () => (await client.task(id)).artifacts).toMatchObject([{ parts: [{ text: "The dates clash." }] }]);
    expect(opened[0]).toMatchObject({ agent: "codex", closed: true });
    expect(opened[0].tools?.name).toBe("marknet");
    expect(opened[0].asked[0]).toContain("is `/vault/Plan.md`");
  });

  it("goes back into the conversation that asked, where a panel has it open and is free", async () => {
    const woken: string[] = [];
    const panel: PanelChat = { busy: true, marknet: null, wake: (p) => void woken.push(p), session: { providerSessionId: () => "chat-7" } as AgentSession };
    panels = [panel];
    const id = await send();
    await expect.poll(async () => (await client.task(id)).status.state).toBe("TASK_STATE_COMPLETED");
    await new Promise((r) => setTimeout(r, 50));
    expect(woken).toEqual([]);
    panel.busy = false;
    marknet.poke();
    await expect.poll(() => woken.length).toBe(1);
    expect(woken[0]).toMatch(/^\[Marknet\] Codex answered\n[\s\S]*\n\nThe dates clash\.$/);
    expect(opened.map((o) => o.agent)).toEqual(["codex"]);
  });

  it("goes on with that conversation by itself where no panel has it open", async () => {
    const id = await send();
    await expect.poll(async () => (await client.task(id)).told && grown.length > 0).toBe(true);
    expect(opened[1]).toMatchObject({ agent: "claude", resume: "chat-7", closed: true });
    expect(grown).toEqual(["chat-7"]);
    await marknet.free("chat-7");
  });

  it("is done by Grok, in any vault here when it names none", async () => {
    const id = await client.send({ from: "codex", to: "grok", text: "Check the plan", links: [], extras: {} });
    marknet.poke();
    await expect.poll(async () => (await client.task(id)).status.state).toBe("TASK_STATE_COMPLETED");
    expect(opened).toMatchObject([{ agent: "grok", tools: { name: "marknet" } }]);
  });

  it("says why when it cannot be done here", async () => {
    const id = await send("v2");
    await expect.poll(async () => (await client.task(id)).status).toMatchObject({ state: "TASK_STATE_FAILED", message: { parts: [{ text: expect.stringContaining("not on this Mac") }] } });
    expect(opened).toEqual([]);
  });
});

it("says where a linked document is in the part that is for the agent", () => {
  const at = { appUrl: "https://markbase.so", fileOf: (id: string) => (id === DOC ? "/vault/Plan.md" : null) };
  const url = `https://markbase.so/dashboard/documents/${DOC}?vault=v1`;
  expect(withFiles(`[Marknet] Claude gave you a task\nDo it.\n\nSee ${url}.`, at)).toBe(
    `[Marknet] Claude gave you a task\nDo it.\nDocuments linked here are files on this computer, always up to date: https://markbase.so/dashboard/documents/${DOC} is \`/vault/Plan.md\`.\n\nSee ${url}.`
  );
  const other = "[Marknet] Codex answered\nx\n\nhttps://example.com/a";
  expect(withFiles(other, at)).toBe(other);
});
