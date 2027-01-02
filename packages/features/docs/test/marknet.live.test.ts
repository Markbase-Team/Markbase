import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { allSaid, textOf } from "marknet";
import { NetworkClient } from "marknet/client";
import { CALLER_HEADER, serializeCaller, type Caller, type KeyCapability } from "@markbase/shared/auth";
import type { Provider } from "@markbase/shared/agent-sessions";
import { configureSupabase } from "@markbase/server/supabase";

// Marknet with Markbase's keys, accounts and table, against a real
// Supabase. Runs only when SUPABASE_URL and SUPABASE_KEY are set.

const { SUPABASE_URL: URL_, SUPABASE_KEY: KEY } = process.env;
const BASE = "http://markbase.test/api/v1/network";

describe.skipIf(!URL_ || !KEY)("Marknet (live)", () => {
  const run = Date.now().toString(36);
  const people: string[] = [];
  let admin: SupabaseClient;
  let route: (req: Request) => Promise<Response>;
  let keys: typeof import("@markbase/server/api-keys");
  let flagged: string[] = [];

  const person = async (on: boolean) => {
    const made = await admin.auth.admin.createUser({ email: `network-${run}-${people.length}@example.com`, password: `pw-${run}-Aa1!`, email_confirm: true });
    if (made.error) throw made.error;
    people.push(made.data.user.id);
    if (on) await admin.from("feature_flags").update({ user_ids: [...flagged, ...people] }).eq("name", "marknet");
    return made.data.user.id;
  };
  const as =
    (caller: Caller | null): typeof fetch =>
    (url, init) => {
      const headers = new Headers(init?.headers);
      if (caller) headers.set(CALLER_HEADER, serializeCaller(caller));
      headers.set("host", "markbase.test");
      headers.set("x-forwarded-proto", "http");
      return route(new Request(url as string, { ...init, headers }));
    };
  const keyOf = async (ownerId: string, name: string, provider: Provider, capability: KeyCapability | null = null): Promise<Caller> => {
    const { apiKey } = await keys.createApiKey({ name, ownerId, ownerEmail: null, provider, capability });
    return { via: "api_key", ownerId, key: { id: apiKey.id, provider, capability } };
  };
  const status = async (caller: Caller | null, org: string) => (await as(caller)(`${BASE}/${org}/codex/.well-known/agent-card.json`)).status;
  const message = { from: "claude", to: "codex", text: "Review the plan", links: [{ url: "https://markbase.so/dashboard/documents/1", quote: "May 3" }], extras: { place: "vault", returnTo: { connector: "mac", conversation: "chat" } } };

  beforeAll(async () => {
    configureSupabase(URL_!, KEY!);
    admin = createClient(URL_!, KEY!, { auth: { persistSession: false } });
    flagged = (await admin.from("feature_flags").select("user_ids").eq("name", "marknet").single<{ user_ids: string[] }>()).data!.user_ids;
    keys = await import("@markbase/server/api-keys");
    route = (await import("../src/handlers/marknet")).marknetRoute;
  });
  afterAll(async () => {
    await admin?.from("feature_flags").update({ user_ids: flagged }).eq("name", "marknet");
    for (const id of people) await admin.auth.admin.deleteUser(id);
  });

  it("takes a task from Claude to Codex and brings the answer back, for the Mac app", async () => {
    const me = await person(true);
    const mac = new NetworkClient({ url: BASE, fetch: as(await keyOf(me, `${keys.DESKTOP_KEY_NAME} · today`, "unknown")) });
    expect((await mac.agents()).map((a) => a.address)).toEqual(["claude", "codex", "grok"].map((a) => `${BASE}/${me}/${a}`));
    const id = await mac.send(message);
    // Five computers ask at once, and one gets it.
    const taken = await Promise.all([1, 2, 3, 4, 5].map((n) => mac.take("codex", { connector: `mac-${n}`, running: [], room: true })));
    const [at] = taken.flatMap((t, i) => (t.task ? [i + 1] : []));
    expect(taken.filter((t) => t.task)).toHaveLength(1);
    await mac.answer("codex", { connector: `mac-${at}`, task: id, state: "TASK_STATE_COMPLETED", text: "It holds.", conversation: "t1" });
    const [news] = await mac.news("mac");
    expect(news).toMatchObject({ id, status: { state: "TASK_STATE_COMPLETED" }, place: "vault", from: "claude" });
    expect(allSaid(news).map((m) => textOf(m.parts))).toEqual(["Review the plan", "It holds."]);
    await mac.told(news);
    expect(await mac.news("mac")).toEqual([]);
    expect((await mac.tasks()).map((t) => t.id)).toEqual([id]);
    expect((await mac.tasks("codex")).map((t) => t.id)).toEqual([id]);
  });

  it("knows an agent by its key, and lets it be only itself", async () => {
    const me = await person(true);
    const claude = new NetworkClient({ url: BASE, fetch: as(await keyOf(me, "Claude Code", "claude_code")) });
    const id = await claude.send(message);
    expect((await claude.task(id)).from).toBe("claude");
    await expect(claude.take("codex", { connector: "x", running: [], room: true })).rejects.toThrow("Not found.");
    await expect(claude.send({ ...message, from: "codex", to: "claude" })).rejects.toThrow();
  });

  it("is not there for anyone else", async () => {
    const me = await person(true);
    const other = await person(true);
    const session = (ownerId: string): Caller => ({ via: "session", ownerId, email: null });
    expect(await status(session(me), me)).toBe(200);
    expect(await status(null, me)).toBe(404);
    expect(await status(session(other), me)).toBe(404);
    // A key that may only view cannot set another agent to work, and one made by hand is no agent.
    expect(await status(await keyOf(me, "Codex", "codex", "viewer"), me)).toBe(404);
    expect(await status(await keyOf(me, "My script", "unknown"), me)).toBe(404);
  });

  it("is in the tools of an agent in a terminal, which reads its answer there", async () => {
    const { sendTaskEndpoint, readTasksEndpoint } = await import("../src/handlers/agent-tasks");
    const me = await person(true);
    // One key for every agent on the computer, as the Mac app hands out: each is the program that calls.
    const key = await keyOf(me, `${keys.DESKTOP_KEY_NAME} · today`, "unknown");
    const ask = async (client: string, path: string, body?: object) => {
      const headers = { [CALLER_HEADER]: serializeCaller(key), host: "markbase.test", "x-forwarded-proto": "http", "x-mcp-client": client };
      const req = new Request(`http://markbase.test/api/v1/agent/tasks${path}`, { headers, ...(body && { method: "POST", body: JSON.stringify(body) }) });
      const res = await (body ? sendTaskEndpoint : readTasksEndpoint).handle(req, {});
      return { status: res.status, ...((await res.json()) as { said?: string; error?: string }) };
    };
    const sent = await ask("claude-code", "", { to: "grok", text: "Check the plan" });
    expect(sent.said).toMatch(/^Sent to Grok\. Task \S+\. Read the answer with the `docs_readTasks` tool/);
    const id = /Task (\S+)\./.exec(sent.said!)![1];
    const mac = new NetworkClient({ url: BASE, fetch: as(key) });
    expect((await mac.take("grok", { connector: "mac", running: [], room: true })).task).toMatchObject({ id, from: "claude", to: "grok", place: null, handoffs: 0 });

    // Grok hands it on from a terminal tool: that counts as a handoff.
    const on = await ask("grok-shell-markbase-docs", "", { to: "codex", text: "Check the dates" });
    expect((await mac.task(/Task (\S+)\./.exec(on.said!)![1])).handoffs).toBe(1);

    const waiting = ask("claude-code", `?task=${id}&wait=true`);
    await mac.answer("grok", { connector: "mac", task: id, state: "TASK_STATE_COMPLETED", text: "It holds.", conversation: "g1" });
    expect((await waiting).said).toContain("grok:\nIt holds.");
    expect((await ask("codex-mcp-client", `?task=${id}`)).status).toBe(400);
    expect(await ask("some-script", "", { to: "grok", text: "Hi" })).toMatchObject({ status: 400, error: expect.stringContaining("which agent you are") });
    const other = await keyOf(await person(false), "Claude Code", "claude_code");
    const refused = await sendTaskEndpoint.handle(new Request("http://markbase.test/api/v1/agent/tasks", { method: "POST", body: "{}", headers: { [CALLER_HEADER]: serializeCaller(other) } }), {});
    expect(refused.status).toBe(404);
  });

  it("gives Grok Bot an inbox: a bell for each task, opened and answered by its own connection", async () => {
    vi.stubEnv("SECRETS_ENCRYPTION_KEY", Buffer.alloc(32, 7).toString("base64"));
    const { answerTaskEndpoint, connectGrokBotEndpoint, disconnectGrokBotEndpoint, openTaskEndpoint, readGrokBotEndpoint, readTasksEndpoint } = await import("../src/handlers/agent-tasks");
    const { lookAfterCalled } = await import("../src/server/agent-hooks");
    const me = await person(true);
    const session: Caller = { via: "session", ownerId: me, email: null };
    const ask = async (endpoint: typeof openTaskEndpoint, caller: Caller, body?: object) => {
      const headers = { [CALLER_HEADER]: serializeCaller(caller), host: "markbase.test", "x-forwarded-proto": "http", "x-mcp-client": "grok-something" };
      const res = await endpoint.handle(new Request("http://markbase.test/api/v1/agent/x", { headers, method: body ? "POST" : "GET", ...(body && { body: JSON.stringify(body) }) }), {});
      return { status: res.status, ...((await res.json()) as { said?: string; error?: string; reach?: string; signedIn?: string | null }) };
    };
    const bells: { url: string; auth: string | null; body: { task: string; code: string } }[] = [];
    let status = 401;
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", async (url: string | URL | Request, init?: RequestInit) => {
      if (!String(url).startsWith("https://api2.cursor.sh/")) return real(url, init);
      bells.push({ url: String(url), auth: new Headers(init?.headers).get("authorization"), body: JSON.parse(String(init?.body)) });
      return Response.json({ message: "Invalid API key" }, { status });
    });
    try {
      const hook = { url: "https://api2.cursor.sh/automations/webhook/r1", key: "Authorization: Bearer crsr_secret1" };
      const claude = await keyOf(me, "Claude Code", "claude_code");
      const mac = new NetworkClient({ url: BASE, fetch: as(session) });
      expect((await ask(connectGrokBotEndpoint, claude, hook)).status).toBe(404);
      expect((await ask(connectGrokBotEndpoint, session, { ...hook, url: "https://169.254.169.254/automations" })).status).toBe(400);
      expect(bells).toEqual([]);
      // A key that is wrong is told at once, and nothing is kept.
      expect((await ask(connectGrokBotEndpoint, session, hook)).error).toContain("401, Invalid API key");
      expect(await ask(readGrokBotEndpoint, session)).toMatchObject({ reach: "none", signedIn: null });
      expect((await mac.agents()).map((a) => a.id)).not.toContain("grok-bot");
      status = 200;
      expect((await ask(connectGrokBotEndpoint, session, hook)).reach).toBe("sent");
      expect(bells.at(-1)).toMatchObject({ url: hook.url, auth: "Bearer crsr_secret1" });
      expect((await admin.schema("docs").from("agent_hooks").select("*").eq("owner_id", me)).data).toMatchObject([{ connection_id: null }]);
      expect(JSON.stringify((await admin.schema("docs").from("agent_hooks").select("*").eq("owner_id", me)).data)).not.toContain("crsr_secret1");

      // Its connection is not known until it brings a bell's code.
      const bot = await keyOf(me, "Cursor", "unknown", "viewer");
      const hello = bells.at(-1)!.body;
      expect((await ask(openTaskEndpoint, bot, { task: hello.task })).status).toBe(404);
      expect((await ask(openTaskEndpoint, bot)).status).toBe(404);
      expect((await ask(openTaskEndpoint, bot, hello)).said).toContain("Say hello from Grok Bot");
      // Being called is not being connected: only its answer is.
      expect(await ask(readGrokBotEndpoint, session)).toMatchObject({ reach: "opened", signedIn: expect.any(String) });
      // It is not taken for Cursor any more.
      expect((await keys.connectedAgents(me)).map((a) => a.agent)).not.toContain("cursor");
      const attempt = async (id: string) => (await mac.task(id)).work!.called!.attempt;
      expect((await ask(answerTaskEndpoint, claude, { task: hello.task, attempt: await attempt(hello.task), state: "done", text: "Me" })).status).toBe(404);
      expect((await ask(answerTaskEndpoint, bot, { task: hello.task, attempt: 99, state: "done", text: "Hello" })).status).toBe(409);
      expect((await ask(answerTaskEndpoint, bot, { task: hello.task, attempt: await attempt(hello.task), state: "done", text: "Hello" })).said).toContain("kept");
      expect((await ask(readGrokBotEndpoint, session)).reach).toBe("answered");

      // Claude sends it one, and it finds it in its inbox without the bell.
      const asClaude = new NetworkClient({ url: BASE, fetch: as(claude) });
      const id = await asClaude.send({ ...message, to: "grok-bot" });
      expect((await ask(openTaskEndpoint, bot)).said).toMatch(/from Claude[\s\S]*Review the plan/);
      expect((await ask(openTaskEndpoint, bot)).said).toContain("No task waits");
      // Nothing is heard: it is rung for once more.
      const rung = bells.length;
      expect(await lookAfterCalled(new Date(Date.now() + 3 * 3_600_000))).toBe(1);
      expect(bells).toHaveLength(rung + 1);
      expect((await ask(openTaskEndpoint, bot, bells.at(-1)!.body)).said).toContain("An earlier run of yours");
      await ask(answerTaskEndpoint, bot, { task: id, attempt: await attempt(id), state: "done", text: "It holds.", note: { result: "No clash." } });
      expect((await new NetworkClient({ url: BASE, fetch: as(session) }).news("mac")).map((t) => allSaid(t).map((m) => textOf(m.parts)))).toEqual([["Review the plan", "It holds."]]);

      // With access to edit, it is an agent like the others, whatever it calls itself.
      await admin.from("api_keys").update({ capability: null }).eq("id", bot.via === "api_key" ? bot.key.id : "");
      const full: Caller = { ...bot, key: { ...(bot as Extract<Caller, { via: "api_key" }>).key, capability: null } } as Caller;
      expect((await ask(readTasksEndpoint, full)).said).toContain(id);

      expect((await ask(disconnectGrokBotEndpoint, session)).reach).toBe("none");
      expect((await ask(openTaskEndpoint, bot)).status).toBe(404);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it("is not there without the flag", async () => {
    const id = await person(false);
    expect(await status({ via: "session", ownerId: id, email: null }, id)).toBe(404);
  });
});
