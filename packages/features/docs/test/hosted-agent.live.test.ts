import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { CALLER_HEADER, serializeCaller, type Caller } from "@markbase/shared/auth";
import { HOSTED_AGENT_NAME, HOSTED_SAYS, revisionsOf, type HostedEvent } from "@markbase/shared/docs";
import type { Json, JsonObject } from "@markbase/shared/json";
import { configureSupabase } from "@markbase/server/supabase";
import { setAfterResponse } from "@markbase/server/after-response";

// Markbase's Claude against a real Supabase, with a stand-in for the service
// its model runs in. Runs only when SUPABASE_URL and SUPABASE_KEY are set.

const { SUPABASE_URL: URL_, SUPABASE_KEY: KEY } = process.env;

interface Asked {
  system: string;
  messages: { role: string; text: string }[];
  source: { url: string; key: string };
  limit: number;
}
type Say = (event: JsonObject) => void;
type Tool = (name: string, input: JsonObject) => Promise<{ status: number; text: string; refused?: boolean }>;

describe.skipIf(!URL_ || !KEY)("Markbase's Claude (live)", () => {
  const run = Date.now().toString(36);
  let admin: SupabaseClient;
  let S: typeof import("../src/server");
  let H: typeof import("../src/handlers/hosted-agent");
  let service: Server;
  const people: string[] = [];
  /** What the model does in this test. */
  let script: (say: Say, tool: Tool, asked: Asked, gone: Promise<void>) => Promise<void>;
  let asked: Asked;
  const work: Promise<void>[] = [];

  const person = async () => {
    const made = await admin.auth.admin.createUser({ email: `hosted-${run}-${people.length}@example.com`, password: `pw-${run}-Aa1!`, email_confirm: true });
    if (made.error) throw made.error;
    people.push(made.data.user.id);
    return { id: made.data.user.id, vault: (await S.createVault({ name: "Notes", owner_id: made.data.user.id })).id };
  };
  const call = (userId: string, method = "GET", body?: Json, path = "", caller: Caller = { via: "session", ownerId: userId, email: null }) =>
    new Request(`http://markbase.test/api/v1${path}`, { method, headers: { [CALLER_HEADER]: serializeCaller(caller), "content-type": "application/json" }, ...(body !== undefined && { body: JSON.stringify(body) }) });
  const ask = (who: { id: string; vault: string }, body: JsonObject) => H.askClaudeEndpoint.handle(call(who.id, "POST", body), { id: who.vault });
  const eventsOf = async (res: Response): Promise<HostedEvent[]> => (await res.text()).trim().split("\n").map((l) => JSON.parse(l) as HostedEvent);
  const standing = async (who: { id: string; vault: string }) => (await (await H.claudeEndpoint.handle(call(who.id), { id: who.vault })).json()) as { allowance: { used: number; closed: string | null }; chats: { id: string; docIds: string[]; title: string }[] };
  const answers: typeof script = async (say) => {
    say({ type: "text", text: "Hello." });
    say({ type: "end", end: "done", cost: 0.04 });
  };

  beforeAll(async () => {
    configureSupabase(URL_!, KEY!);
    admin = createClient(URL_!, KEY!, { auth: { persistSession: false } });
    [S, H] = await Promise.all([import("../src/server"), import("../src/handlers/hosted-agent")]);
    service = createServer(async (req, res) => {
      let text = "";
      for await (const part of req) text += part;
      asked = JSON.parse(text) as Asked;
      res.writeHead(200, { "content-type": "application/x-ndjson" });
      const tool: Tool = async (name, input) => {
        const done = await H.claudeToolEndpoint.handle(new Request(asked.source.url, { method: "POST", headers: { authorization: `Bearer ${asked.source.key}` }, body: JSON.stringify({ name, input }) }), {});
        return { status: done.status, ...((await done.json()) as { text: string; refused?: boolean }) };
      };
      const gone = new Promise<void>((r) => res.on("close", r));
      await script((event) => void res.write(`${JSON.stringify(event)}\n`), tool, asked, gone);
      res.end();
    });
    await new Promise<void>((r) => service.listen(0, "127.0.0.1", r));
    process.env.MARKDREAM_URL = `http://127.0.0.1:${(service.address() as AddressInfo).port}`;
    process.env.MARKDREAM_API_KEY = "test";
    setAfterResponse((w) => void work.push(w()));
  }, 30_000);

  afterEach(async () => {
    await Promise.all(work.splice(0));
    process.env.HOSTED_AGENT_DAILY_LIMIT = "1000000";
  });
  process.env.HOSTED_AGENT_DAILY_LIMIT = "1000000";

  afterAll(async () => {
    setAfterResponse(undefined);
    service?.close();
    for (const id of people) {
      await admin.schema("docs").from("documents").delete().eq("owner_id", id);
      await admin.schema("docs").from("vaults").delete().eq("owner_id", id);
      await admin.auth.admin.deleteUser(id);
    }
  });

  it("writes a document, changes it as tracked changes, and keeps the conversation", async () => {
    const who = await person();
    script = async (say, tool) => {
      say({ type: "tool", id: "t1", name: "Write" });
      say({ type: "tool-call", id: "t1", name: "Write", input: { file_path: "Launch plan.md", content: "# Launch plan\n\nWe launch in March.\n" } });
      expect(await tool("Write", { file_path: "Launch plan.md", content: "# Launch plan\n\nWe launch in March.\n" })).toMatchObject({ status: 200 });
      say({ type: "tool-result", id: "t1" });
      say({ type: "text", text: "I wrote it." });
      say({ type: "end", end: "done", cost: 0.05 });
    };
    const first = await eventsOf(await ask(who, { message: "Plan a launch" }));
    const chat = (first[0] as Extract<HostedEvent, { type: "chat" }>).id;
    expect(first.at(-1)).toMatchObject({ type: "end", error: null, allowance: { used: 1, limit: 10, closed: null } });
    const { chats } = await standing(who);
    expect(chats).toMatchObject([{ id: chat, title: "Plan a launch" }]);
    const doc = (await S.getDocument(chats[0].docIds[0]))!;
    expect(doc).toMatchObject({ path: "Launch plan.md", owner_id: who.id, vault_id: who.vault });

    script = async (say, tool, { messages }) => {
      expect(messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
      expect(messages[1].text).toContain("[Wrote Launch plan.md]");
      expect(messages[2].text).toContain("Launch plan.md");
      // Read first, or it is refused.
      expect((await tool("Read", { file_path: "Launch plan.md" })).text).toContain("We launch in March.");
      expect(await tool("Edit", { file_path: "Launch plan.md", old_string: "in March", new_string: "in April" })).toMatchObject({ status: 200 });
      expect(await tool("Edit", { file_path: "Launch plan.md", old_string: "in June", new_string: "in May" })).toMatchObject({ refused: true });
      say({ type: "text", text: "Moved." });
      say({ type: "end", end: "done", cost: 0.02 });
    };
    await eventsOf(await ask(who, { message: "Make it April", chat, doc: doc.id }));
    const found = await S.getDocument(doc.id);
    const seen = await S.readDocCrdt(doc.id, found!.content, (d) => ({ text: found!.content, revisions: revisionsOf(d, `user:${who.id}`) }));
    expect(seen.text).toContain("We launch in April.");
    expect(seen.revisions.revisions.length).toBeGreaterThan(0);
    expect(JSON.stringify(seen.revisions.revisions)).toContain(HOSTED_AGENT_NAME);

    const { turns } = (await (await H.claudeChatEndpoint.handle(call(who.id), { id: who.vault, chat })).json()) as { turns: { role: string; blocks: JsonObject[] }[] };
    expect(turns.map((t) => t.role)).toEqual(["user", "assistant", "user", "assistant"]);
    // The document's text is not kept a second time.
    expect(JSON.stringify(turns)).not.toContain("We launch in March");
    // Nor can anyone else read it.
    const other = await person();
    expect((await H.claudeChatEndpoint.handle(call(other.id), { id: other.vault, chat })).status).toBe(404);
    expect((await H.claudeChatEndpoint.handle(call(other.id), { id: who.vault, chat })).status).toBe(403);
  });

  it("reaches one vault, for as long as the request runs", async () => {
    const [who, other] = [await person(), await person()];
    const by = { kind: "user" as const, userId: other.id, name: "Other" };
    await S.createDocument({ title: "Secret", content: "The code is 1234", owner_id: other.id, by, vault_id: other.vault, path: "Secret.md" });
    const second = (await S.createVault({ name: "Second", owner_id: who.id })).id;
    await S.createDocument({ title: "Mine", content: "In my other vault", owner_id: who.id, by: { ...by, userId: who.id }, vault_id: second, path: "Mine.md" });
    let kept!: Tool;
    script = async (say, tool) => {
      kept = tool;
      for (const file_path of ["Secret.md", "Mine.md", "../Secret.md"]) expect(await tool("Read", { file_path })).toMatchObject({ refused: true });
      expect((await tool("Grep", { pattern: "code" })).text).not.toContain("1234");
      expect((await tool("Glob", { pattern: "**" })).text).not.toContain("Mine");
      expect(await tool("Bash", { command: "ls" })).toMatchObject({ refused: true });
      await answers(say, tool, asked, Promise.resolve());
    };
    expect((await eventsOf(await ask(who, { message: "Look around" }))).at(-1)).toMatchObject({ error: null });
    expect((await kept("Glob", { pattern: "**" })).status).toBe(401);
    // Someone who is not in the vault cannot ask in it.
    expect((await ask({ id: who.id, vault: other.vault }, { message: "Hi" })).status).toBe(403);
  });

  it("gives ten requests, one at a time, and none for a failure that gave nothing", async () => {
    const who = await person();
    script = async (say) => say({ type: "failed", cost: 0.01 });
    expect((await eventsOf(await ask(who, { message: "Hi" }))).at(-1)).toMatchObject({ error: HOSTED_SAYS.failed, allowance: { used: 0 } });

    let finish!: () => void;
    script = async (say, ...rest) => {
      await new Promise<void>((r) => (finish = r));
      await answers(say, ...rest);
    };
    const running = await ask(who, { message: "Hi" });
    expect((await ask(who, { message: "And another" })).status).toBe(409);
    await expect.poll(() => typeof finish).toBe("function");
    finish();
    await eventsOf(running);

    script = answers;
    for (let i = 1; i < 10; i++) await eventsOf(await ask(who, { message: `Hi ${i}` }));
    const refused = await ask(who, { message: "One more" });
    expect(refused.status).toBe(402);
    expect(await refused.json()).toMatchObject({ error: HOSTED_SAYS.used, allowance: { used: 10, closed: "used" } });
  }, 30_000);

  it("stops for everyone at the day's limit", async () => {
    const who = await person();
    process.env.HOSTED_AGENT_DAILY_LIMIT = "0.05";
    expect(await (await ask(who, { message: "Hi" })).json()).toMatchObject({ error: HOSTED_SAYS.busy, allowance: { used: 0, closed: "busy" } });
    delete process.env.HOSTED_AGENT_DAILY_LIMIT;
    expect((await ask(who, { message: "Hi" })).status).toBe(404);
  });

  it("goes on when the page is closed, and stops when asked", async () => {
    const who = await person();
    script = async (say) => {
      say({ type: "text", text: "First. " });
      await new Promise((r) => setTimeout(r, 200));
      say({ type: "text", text: "Last." });
      say({ type: "end", end: "done", cost: 0.02 });
    };
    const res = await ask(who, { message: "Hi" });
    await res.body!.cancel();
    await Promise.all(work);
    const [{ id }] = (await standing(who)).chats;
    expect(JSON.stringify(await S.hostedTranscript(who.id, who.vault, id))).toContain("First. Last.");

    script = async (say, _tool, _asked, gone) => {
      say({ type: "text", text: "A long one" });
      await gone;
    };
    const long = await ask(who, { message: "Go on", chat: id });
    await H.stopClaudeEndpoint.handle(call(who.id, "POST"), { id: who.vault });
    expect((await eventsOf(long)).at(-1)).toMatchObject({ type: "end", error: null, allowance: { used: 2 } });
  }, 20_000);

  it("is asked by the person, not by an agent's key", async () => {
    const who = await person();
    const key: Caller = { via: "api_key", ownerId: who.id, key: { id: crypto.randomUUID(), provider: "claude_code", capability: "owner" } };
    expect((await H.askClaudeEndpoint.handle(call(who.id, "POST", { message: "Hi" }, "", key), { id: who.vault })).status).toBe(403);
  });
});
