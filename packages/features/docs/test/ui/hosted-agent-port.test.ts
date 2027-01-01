import { afterEach, beforeEach, expect, it } from "vitest";
import type { StreamChunk } from "@markbase/agent";
import { api } from "@markbase/shared/api-client";
import type { HostedEvent } from "@markbase/shared/docs";
import { hostedAgentPort } from "../../src/ui/hosted-agent-port";
import type { Outcome } from "../../src/ui/ports";

// The website's agent port: a streamed answer becomes the pieces the panel
// takes from the Mac's agent, whatever way the network cuts it.

let answer: () => Response;
const asked: { path: string; body: string }[] = [];
beforeEach(() => {
  asked.length = 0;
  api.configureTransport(async (req) => {
    asked.push({ path: req.path, body: String(req.body) });
    return answer();
  });
});
afterEach(() => api.configureTransport(null));

const allowance = { used: 1, limit: 10, closed: null };
const input = { file_path: "Launch plan.md", content: "# Launch plan\n\nWe launch in March, with the people who already buy our coffee." };
const said: HostedEvent[] = [
  { type: "chat", id: "c1" },
  { type: "text", text: "Résumé first." },
  { type: "tool", id: "t1", name: "Write" },
  ...JSON.stringify(input).match(/.{1,30}/g)!.map((delta): HostedEvent => ({ type: "tool-input", id: "t1", delta })),
  { type: "tool-call", id: "t1", name: "Write", input },
  { type: "tool-result", id: "t1", refused: false },
  { type: "ping" },
];
const end: HostedEvent = { type: "end", error: null, allowance };

/** The events as bytes, cut every seven of them. */
function streamed(events: HostedEvent[]): Response {
  const bytes = new TextEncoder().encode(events.map((e) => `${JSON.stringify(e)}\n`).join(""));
  return new Response(new ReadableStream({ start(c) { for (let i = 0; i < bytes.length; i += 7) c.enqueue(bytes.slice(i, i + 7)); c.close(); } }));
}

async function hear(events: HostedEvent[]): Promise<{ chunks: StreamChunk[]; result: Outcome; port: ReturnType<typeof hostedAgentPort> }> {
  answer = () => streamed(events);
  const port = hostedAgentPort();
  const chunks: StreamChunk[] = [];
  port.chat.onChunk("s", (c) => chunks.push(c));
  const ended = new Promise<Outcome>((r) => port.chat.onEnd("s", r));
  expect(await port.chat.start("s", { prompt: "brief: Plan a launch", message: "Plan a launch", vaultId: "v", docId: "d" })).toEqual({ ok: true });
  return { chunks, result: await ended, port };
}

it("shows a document as it is written, and knows the conversation and what is left", async () => {
  const { chunks, result, port } = await hear([...said, end]);
  expect(result).toEqual({ ok: true });
  expect(JSON.parse(asked[0].body)).toEqual({ prompt: "brief: Plan a launch", message: "Plan a launch", doc: "d" });
  expect(chunks[0]).toEqual({ type: "session", sessionId: "c1" });
  expect(chunks[1]).toEqual({ type: "text", content: "Résumé first." });
  const writes = chunks.flatMap((c) => (c.type === "tool_use" && typeof c.input.content === "string" ? [c.input.content] : []));
  expect(writes.length).toBeGreaterThan(2);
  expect(writes[0].length).toBeLessThan(input.content.length);
  expect(writes.at(-1)).toBe(input.content);
  expect(chunks.at(-1)).toMatchObject({ type: "tool_result", id: "t1" });
  expect(port.hosted?.current()).toEqual(allowance);
});

it("gives the models to choose from, and sends the one that was chosen", async () => {
  const models = [{ id: "a", name: "A", maker: "Acme", price: { input: 1, output: 2 } }];
  answer = () => Response.json({ allowance, chats: [], models });
  const port = hostedAgentPort();
  expect(port.hosted?.models()).toEqual([]);
  await port.hosted?.read("v");
  expect(port.hosted?.models()).toEqual(models);
  answer = () => streamed([end]);
  await port.chat.start("s", { prompt: "Hi", message: "Hi", vaultId: "v", model: "a" });
  expect(JSON.parse(asked[1].body)).toEqual({ prompt: "Hi", message: "Hi", model: "a" });
});

it("sends the files, and their names for the conversation", async () => {
  answer = () => streamed([end]);
  const looks = [{ mediaType: "image/png" as const, data: "AAAA" }];
  await hostedAgentPort().chat.start("s", { prompt: "Look", message: "Look", vaultId: "v", files: [{ name: "A.png", kind: "image", file: new File([], "A.png"), looks }] });
  expect(JSON.parse(asked[0].body)).toMatchObject({ message: "Look", prompt: expect.stringContaining("`A.png` (image)"), files: looks, attached: [{ name: "A.png", kind: "image" }] });
});

it("says so when the connection goes before the end", async () => {
  expect((await hear(said)).result).toMatchObject({ ok: false, error: expect.stringContaining("connection was lost") });
});

it("gives the server's own sentence, and what is left, when it is refused", async () => {
  answer = () => Response.json({ error: "All used.", allowance: { used: 10, limit: 10, closed: "used" } }, { status: 402 });
  const port = hostedAgentPort();
  expect(await port.chat.start("s", { prompt: "Hi", message: "Hi", vaultId: "v" })).toEqual({ ok: false, error: "All used." });
  expect(port.hosted?.current()?.closed).toBe("used");
});
