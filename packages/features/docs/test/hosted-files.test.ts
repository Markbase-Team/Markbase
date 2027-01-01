import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CALLER_HEADER, serializeCaller } from "@markbase/shared/auth";
import { HOSTED_FILE_BYTES, HOSTED_SAYS, type HostedEvent } from "@markbase/shared/docs";
import type { JsonObject } from "@markbase/shared/json";
import { configureSupabase } from "@markbase/server/supabase";

// Files that come with a request to Markbase's own agent, from the page's
// request to the service's and into the conversation. The database and the
// service are answered here; hosted-agent.live.test.ts has the real one.

const VAULT = vi.hoisted(() => "6f1c2a34-1111-4222-8333-444455556666");
vi.mock("../src/handlers/vaults", () => ({ vaultIn: async () => ({ vault: { id: VAULT } }) }));
const { askClaudeEndpoint } = await import("../src/handlers/hosted-agent");

/** What the service was sent, how it ends, and what was written to the database. */
let told: { messages: { role: string; text: string; files?: object[] }[]; model?: string } | null;
let end: string;
const models = [{ id: "usual", name: "Usual", maker: "Acme", price: { input: 1, output: 1 } }, { id: "other", name: "Other", maker: "Acme", price: { input: 1, output: 1 } }];
let saved: { path: string; body: JsonObject }[];

beforeEach(() => {
  [told, end, saved] = [null, "done", []];
  vi.stubEnv("HOSTED_AGENT_DAILY_LIMIT", "10");
  vi.stubEnv("MARKDREAM_URL", "http://service.test");
  vi.stubEnv("MARKDREAM_API_KEY", "k");
  configureSupabase("http://db.test", "k");
  vi.stubGlobal("fetch", async (at: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(at instanceof Request ? at.url : at);
    const body = (init.body ? JSON.parse(String(init.body)) : {}) as JsonObject;
    if (url.pathname === "/v1/chats/models") return Response.json({ models });
    if (url.host === "service.test") {
      told = body as typeof told & JsonObject;
      return new Response(`${JSON.stringify({ type: "model", model: "usual" })}\n${JSON.stringify({ type: "end", end, cost: 0 })}\n`);
    }
    if (init.method !== "GET") saved.push({ path: url.pathname, body });
    if (url.pathname.endsWith("take_hosted_request")) return Response.json({ outcome: "taken", granted: 0.3 });
    if (url.pathname.endsWith("hosted_standing")) return Response.json({ used: 1, spent: 0, today: 0 });
    return Response.json({ id: "c1", stop_asked: false });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const picture = { mediaType: "image/png", data: "iVBORw0KGgo=" };
const attached = [{ name: "Sketch.png", kind: "image" }];
const ask = (body: JsonObject) =>
  askClaudeEndpoint.handle(new Request(`http://markbase.test/api/v1/vaults/${VAULT}/claude`, { method: "POST", headers: { [CALLER_HEADER]: serializeCaller({ via: "session", ownerId: "u", email: null }) }, body: JSON.stringify(body) }), { id: VAULT });
const events = async (res: Response) => (await res.text()).trim().split("\n").map((l) => JSON.parse(l) as HostedEvent);

it("reach the model with the message, and stay in the conversation by name", async () => {
  const res = await ask({ message: "", prompt: "[Files] …", files: [picture], attached });
  expect(res.status).toBe(200);
  expect((await events(res)).at(-1)).toMatchObject({ type: "end", error: null });
  expect(told!.messages).toEqual([{ role: "user", text: "[Files] …", files: [picture] }]);
  const made = saved.find((s) => s.path.endsWith("hosted_chats"))!.body;
  expect(made.title).toBe("Sketch.png");
  expect(made.turns).toMatchObject([{ role: "user", blocks: [{ kind: "file", name: "Sketch.png", file: "image" }] }, { role: "assistant" }]);
  // The picture itself is not kept.
  expect(JSON.stringify(saved)).not.toContain(picture.data);
});

it("cost none of the free requests when they are more than one can read", async () => {
  end = "heavy";
  const said = await events(await ask({ message: "Sum it up", files: [picture], attached }));
  expect(said).toContainEqual({ type: "notice", text: HOSTED_SAYS.heavy });
  expect(saved.map((s) => s.body)).toContainEqual(expect.objectContaining({ counted: false, cost: 0 }));
});

it("are refused when they are not what the page sends, or too big", async () => {
  const wrong: JsonObject[] = [
    { files: "all", attached },
    { files: [picture] },
    { files: [{ mediaType: "video/mp4", data: "AAAA" }], attached },
    { files: [{ mediaType: "image/png", data: "not base64" }], attached },
    { files: [picture], attached: [{ name: "a", kind: "program" }] },
  ];
  for (const body of wrong) expect((await ask({ message: "Hi", ...body })).status, JSON.stringify(body)).toBe(400);
  expect((await ask({ message: "Hi", attached, files: [{ mediaType: "image/png", data: "A".repeat(HOSTED_FILE_BYTES * 1.4) }] })).status).toBe(413);
  expect((await ask({ message: " " })).status).toBe(400);
  expect(told).toBeNull();
});

it("go to the model that was chosen, and to no other when that one is gone", async () => {
  const res = await ask({ message: "Hi", files: [picture], attached, model: "other" });
  expect((await events(res)).map((e) => e.type)).toEqual(["chat", "end"]);
  expect(told!.model).toBe("other");
  await events(await ask({ message: "Hi" }));
  expect(told!.model).toBeUndefined();

  [told, saved] = [null, []];
  const gone = await ask({ message: "Hi", model: "retired" });
  expect(gone.status).toBe(400);
  expect(await gone.json()).toMatchObject({ error: HOSTED_SAYS.model });
  // None of their requests was taken for it.
  expect(saved.filter((s) => s.path.endsWith("take_hosted_request"))).toEqual([]);
  expect((await ask({ message: "Hi", model: 5 })).status).toBe(400);
  expect(told).toBeNull();
});
