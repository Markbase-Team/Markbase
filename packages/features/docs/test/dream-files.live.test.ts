import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { configureSupabase } from "@markbase/server/supabase";
import { CALLER_HEADER, serializeCaller, type Caller } from "@markbase/shared/auth";

// Which documents are the dream's, against a real Supabase (migration
// 20261224100000_document_is_dream.sql): every document people and their
// agents make is a person's, whatever they put in it, and the database holds
// the rules on a dream file's page id. Runs only when SUPABASE_URL and
// SUPABASE_KEY (the secret key) are set; skips in plain CI.

const URL = process.env.SUPABASE_URL;
const KEY = process.env.SUPABASE_KEY;

describe.skipIf(!URL || !KEY)("dream files (live)", () => {
  const run = Date.now().toString(36);
  let admin: SupabaseClient;
  let H: typeof import("../src/handlers");
  let owner: string;
  let vault: string;
  let otherVault: string;

  const person = (): Caller => ({ via: "session", ownerId: owner, email: `dream-${run}@example.com` }) as Caller;
  const agent = (): Caller => ({ via: "api_key", ownerId: owner, key: { id: `key-${run}`, provider: "claude_code", capability: null } }) as Caller;
  const documents = () => admin.schema("docs").from("documents");

  type Handler = { handle: (req: Request, params: Record<string, string>) => Promise<Response> };
  async function call(handler: Handler, method: string, caller: Caller, id?: string, body?: object) {
    const res = await handler.handle(
      new Request("https://markbase.local/api/v1/x", {
        method,
        headers: { [CALLER_HEADER]: serializeCaller(caller), "content-type": "application/json" },
        body: body && JSON.stringify(body),
      }),
      id ? { id } : {},
    );
    expect(res.status, `${method} ${await res.clone().text()}`).toBeLessThan(300);
    return res;
  }

  async function create(caller: Caller, body: object): Promise<string> {
    const res = await call(H.createDocEndpoint, "POST", caller, undefined, { vault_id: vault, ...body });
    return ((await res.json()) as { doc: { id: string } }).doc.id;
  }
  async function mark(id: string) {
    const { data, error } = await documents().select("is_dream, dream_page_id").eq("id", id).single();
    if (error) throw error;
    return data;
  }
  const PERSONS = { is_dream: false, dream_page_id: null };

  beforeAll(async () => {
    configureSupabase(URL!, KEY!);
    admin = createClient(URL!, KEY!, { auth: { persistSession: false } });
    H = await import("../src/handlers");
    const account = await admin.auth.admin.createUser({ email: `dream-${run}@example.com`, password: `pw-${run}-Aa1!`, email_confirm: true });
    if (account.error) throw account.error;
    owner = account.data.user.id;
    const vaults = await admin.schema("docs").from("vaults").insert([{ name: `A ${run}`, owner_id: owner }, { name: `B ${run}`, owner_id: owner }]).select("id");
    if (vaults.error) throw vaults.error;
    [vault, otherVault] = vaults.data.map((v) => v.id as string);
  }, 30_000);

  afterAll(async () => {
    if (!owner) return;
    await documents().delete().eq("owner_id", owner);
    await admin.schema("docs").from("vaults").delete().eq("owner_id", owner);
    await admin.auth.admin.deleteUser(owner);
  });

  it("a document a person or their agent makes is a person's", async () => {
    expect(await mark(await create(person(), { title: "Notes", content: "Mine.\n" }))).toEqual(PERSONS);
    expect(await mark(await create(agent(), { title: "Plan", content: "Written by an agent.\n" }))).toEqual(PERSONS);
  });

  it("an agent cannot make one the dream's: not in front matter, not in a request, not by an edit", async () => {
    const claim = { is_dream: true, dream_page_id: "page-x" };
    const id = await create(agent(), { title: "Claim", content: "---\nis_dream: true\ndream_page_id: page-x\n---\n\nFirst line.\n", ...claim });
    expect(await mark(id)).toEqual(PERSONS);
    await call(H.renameDocEndpoint, "PATCH", agent(), id, { title: "Renamed", ...claim });
    await call(H.editDocEndpoint, "POST", agent(), id, { quote: "First line.", insert: "Second line.", ...claim });
    expect(await mark(id)).toEqual(PERSONS);
    const { data } = await documents().select("title, content").eq("id", id).single();
    expect(data).toMatchObject({ title: "Renamed", content: expect.stringContaining("Second line.") });
  });

  it("only a dream file can have a page id, and it loses it when a person takes it over", async () => {
    const id = await create(person(), { title: "Page", content: "x\n" });
    expect((await documents().update({ dream_page_id: "page-1" }).eq("id", id)).error?.code).toBe("23514");
    expect((await documents().update({ is_dream: true, dream_page_id: "page-1" }).eq("id", id)).error).toBeNull();
    expect((await documents().update({ is_dream: false }).eq("id", id)).error?.code).toBe("23514");
    expect((await documents().update({ is_dream: false, dream_page_id: null }).eq("id", id)).error).toBeNull();
  });

  it("a vault has one file per page, a trashed one included, and another vault can have the same page", async () => {
    const page = { is_dream: true, dream_page_id: "page-2" };
    const first = await create(person(), { title: "First", content: "x\n" });
    const second = await create(person(), { title: "Second", content: "x\n" });
    const elsewhere = await create(person(), { title: "Elsewhere", content: "x\n", vault_id: otherVault });
    expect((await documents().update(page).eq("id", first)).error).toBeNull();
    await call(H.deleteDocEndpoint, "DELETE", person(), first);
    expect((await documents().select("deleted_at").eq("id", first).single()).data?.deleted_at).not.toBeNull();
    expect((await documents().update(page).eq("id", second)).error?.code).toBe("23505");
    expect((await documents().update(page).eq("id", elsewhere)).error).toBeNull();
  });

  it("a dream file opens, lists and edits like any document, and keeps its mark", async () => {
    const id = await create(person(), { title: "Dream page", content: "Old fact.\n" });
    await documents().update({ is_dream: true, dream_page_id: "page-3" }).eq("id", id);
    await call(H.editDocEndpoint, "POST", person(), id, { quote: "Old fact.", insert: "New fact." });
    expect(await (await call(H.readDocEndpoint, "GET", person(), id)).text()).toContain("New fact.");
    expect(await (await call(H.listDocsEndpoint, "GET", person())).text()).toContain(id);
    expect(await mark(id)).toEqual({ is_dream: true, dream_page_id: "page-3" });
  });
});
