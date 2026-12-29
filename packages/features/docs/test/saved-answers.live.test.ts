import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { CALLER_HEADER, serializeCaller, type Caller } from "@markbase/shared/auth";
import { DREAM_FOLDER, getMarkdown } from "@markbase/shared/docs";
import { documentUrl } from "@markbase/shared/document-url";
import { configureSupabase } from "@markbase/server/supabase";
import type { Actor } from "../src/server/auth";

// An agent's answer saved as a page, through the endpoint, against a real
// Supabase. Runs only when SUPABASE_URL and SUPABASE_KEY are set.

const { SUPABASE_URL: URL, SUPABASE_KEY: KEY } = process.env;
let dreams = true;
vi.mock("../src/server/dream-runs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/dream-runs")>()),
  hasDream: async () => dreams,
}));

interface Answer {
  status: number;
  body: { page?: { id: string; url: string }; code?: string; error?: string; problems?: string[]; pages?: { id: string; title: string; url: string }[] };
}

describe.skipIf(!URL || !KEY)("an answer worth keeping (live)", () => {
  const run = Date.now().toString(36);
  let admin: SupabaseClient;
  let S: typeof import("../src/server");
  let H: typeof import("../src/handlers/dream-runs");
  let me: Extract<Actor, { userId: string }>;
  let owner: string;

  beforeAll(async () => {
    configureSupabase(URL!, KEY!);
    admin = createClient(URL!, KEY!, { auth: { persistSession: false } });
    [S, H] = await Promise.all([import("../src/server"), import("../src/handlers/dream-runs")]);
    const account = await admin.auth.admin.createUser({ email: `answer-${run}@example.com`, password: `pw-${run}-Aa1!`, email_confirm: true });
    if (account.error) throw account.error;
    owner = account.data.user.id;
    me = { kind: "user", userId: owner, name: "Person" };
  }, 30_000);

  afterAll(async () => {
    if (!owner) return;
    await admin.schema("docs").from("documents").delete().eq("owner_id", owner);
    await admin.schema("docs").from("vaults").delete().eq("owner_id", owner);
    await admin.auth.admin.deleteUser(owner);
  });

  async function setup() {
    const vault = await S.createVault({ name: `Answers ${run}`, owner_id: owner });
    const write = async (path: string, content: string) => (await S.createDocument({ title: path.split("/").at(-1)!.replace(".md", ""), content, owner_id: owner, by: me, vault_id: vault.id, path })).id;
    const [pricing, support, secret] = [await write("Pricing.md", "We have a 14 day\ntrial for all."), await write("Support.md", "Money is refunded within 5 days."), await write("Private/Diary.md", "The margin is 80%.")];
    const save = async (body: object | string, capability: "viewer" | null = null): Promise<Answer> => {
      const caller: Caller = { via: "api_key", ownerId: owner, key: { id: crypto.randomUUID(), provider: "claude_desktop", capability } };
      const res = await H.savePageEndpoint.handle(new Request("https://markbase.so/api/v1/x", { method: "POST", headers: { [CALLER_HEADER]: serializeCaller(caller) }, body: typeof body === "string" ? body : JSON.stringify(body) }), { id: vault.id });
      return { status: res.status, body: await res.json() };
    };
    const text = async (id: string) => S.readDocCrdt(id, (await S.getDocument(id))!.content, getMarkdown);
    const trial = `- The trial is 14 days. [Pricing](${pricing}): "a 14 day trial"`;
    const refund = `- Refunds take 5 days. [Support [old]](${documentUrl("https://markbase.so", support, vault.id)}): "refunded within 5 days"`;
    return { vault, write, save, text, pricing, support, secret, trial, refund };
  }

  it("makes a page with its sources by id, and shows the closest page before it makes another", async () => {
    const { vault, save, text, support, trial, refund } = await setup();
    const first = await save({ title: "Trial and refunds", content: `# Trial and refunds\n\n${trial}\n${refund}\n` });
    expect(first.status).toBe(200);
    const { id, url } = first.body.page!;
    expect(url).toContain(id);
    expect(await text(id)).toBe(`${trial}\n- Refunds take 5 days. [Support [old]](${support}): "refunded within 5 days"`);
    expect((await S.getDocument(id))!).toMatchObject({ is_dream: true, path: `${DREAM_FOLDER}/trial-and-refunds.md`, title: "Trial and refunds" });
    // The next dream is not sent it as something new to read.
    const { data } = await admin.schema("docs").from("dream_changes").select("doc_id").eq("doc_id", id);
    expect(data).toEqual([]);

    expect(await save({ title: "Trial and refunds", content: `${trial}\n${refund}`, separate: true })).toMatchObject({ status: 409, body: { code: "name_taken" } });
    const near = await save({ title: "Trial length", content: `${trial}\n${refund}` });
    expect(near).toMatchObject({ status: 409, body: { code: "similar_pages", pages: [{ id, title: "Trial and refunds" }] } });
    expect((await save({ title: "Trial length", content: `${trial}\n${refund}`, separate: true })).status).toBe(200);
    // A title with no Latin letters has a name all the same.
    const other = await save({ title: "试用", content: `${trial}\n${refund}`, separate: true });
    expect((await S.getDocument(other.body.page!.id))!.path).toMatch(new RegExp(`^${DREAM_FOLDER}/answer-[0-9a-f]{8}\\.md$`));

    // One a person deleted stays deleted.
    await S.deleteDocumentGroup(id);
    expect(await save({ title: "Trial and refunds", content: `${trial}\n${refund}`, separate: true })).toMatchObject({ status: 409, body: { code: "deleted_by_person" } });
    expect((await S.livePages(vault.id)).map((p) => p.title).sort()).toEqual(["Trial length", "试用"]);
  }, 60_000);

  it("adds to a page above its links, and keeps what is there", async () => {
    const { save, text, trial, refund, support } = await setup();
    const byId = `- Refunds take 5 days. [Support](${support}): "refunded within 5 days"`;
    const { id } = (await save({ title: "Money", content: `${trial}\n${refund}\n\nSee also: [[plans]]` })).body.page!;
    expect((await save({ title: "Money", content: byId, page: id })).body.page!.id).toBe(id);
    expect((await text(id)).split("\n").filter(Boolean)).toEqual([trial, expect.stringContaining("[Support [old]]"), byId, "See also: [[plans]]"]);
    const more = await save({ title: "Money", content: byId, page: id });
    expect(more.status).toBe(200);
    expect(await save({ title: "Money", content: Array(40).fill(byId).join("\n"), page: id })).toMatchObject({ status: 422, body: { problems: [expect.stringContaining("at most 40 lines")] } });
    expect(await save({ title: "Money", content: byId, page: support })).toMatchObject({ status: 404, body: { code: "no_such_page" } });
  }, 60_000);

  it("saves nothing that its documents do not say, or that is private", async () => {
    const { vault, save, trial, refund, pricing, secret } = await setup();
    const wrong = await save({
      title: "X",
      content: `Just so.\n- 30 days. [Pricing](${pricing}): "a 30 day trial"\n- Rich. [Diary](${secret}): "The margin is 80%."\n- [Web](https://example.com): "Hi"`,
    });
    expect(wrong).toMatchObject({ status: 422, body: { code: "not_a_page" } });
    expect(wrong.body.problems).toEqual([expect.stringContaining("cites no document"), expect.stringContaining("not in document"), expect.stringContaining(`${secret} is not a document`), expect.stringContaining("https://example.com is not a document")]);
    expect((await save({ title: "X", content: trial })).body.problems).toEqual([expect.stringContaining("one document")]);
    for (const body of ["no json", { title: " ", content: "x" }, { title: "x" }, { title: "x", content: "x", page: 5 }]) expect((await save(body)).status).toBe(400);
    expect((await save({ title: "X", content: `${trial}\n${refund}` }, "viewer")).status).toBe(403);
    dreams = false;
    expect((await save({ title: "X", content: `${trial}\n${refund}` })).status).toBe(404);
    dreams = true;
    expect(await S.livePages(vault.id)).toEqual([]);
  }, 60_000);

  it("keeps ten between two dreams", async () => {
    const { save, trial, refund, vault } = await setup();
    const content = `${trial}\n${refund}`;
    const all = await Promise.all(Array.from({ length: S.ANSWERS_BETWEEN_DREAMS }, (_, i) => save({ title: `Topic ${i}`, content, separate: true })));
    expect(all.map((r) => r.status)).toEqual(Array(S.ANSWERS_BETWEEN_DREAMS).fill(200));
    expect(await save({ title: "One more", content, separate: true })).toMatchObject({ status: 409, body: { code: "too_many_answers" } });
    const { error } = await admin.schema("docs").from("dream_runs").insert({ id: crypto.randomUUID(), vault_id: vault.id, owner_id: owner, status: "completed", started_at: new Date().toISOString(), ended_at: new Date(Date.now() + 1000).toISOString() });
    expect(error).toBeNull();
    expect((await save({ title: "One more", content, separate: true })).status).toBe(200);
  }, 60_000);
});
