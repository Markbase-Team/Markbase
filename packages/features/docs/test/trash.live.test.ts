import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { CALLER_HEADER, serializeCaller, type Caller } from "@markbase/shared/auth";
import type { VaultTrash } from "@markbase/shared/docs";
import { configureSupabase } from "@markbase/server/supabase";
import type { Actor } from "../src/server/auth";

// Deleting documents and bringing them back, through the endpoints, against a
// real Supabase. Runs only when SUPABASE_URL and SUPABASE_KEY are set.

const { SUPABASE_URL: URL, SUPABASE_KEY: KEY } = process.env;

describe.skipIf(!URL || !KEY)("a vault's trash (live)", () => {
  const run = Date.now().toString(36);
  let admin: SupabaseClient;
  let S: typeof import("../src/server");
  let H: typeof import("../src/handlers");
  let owner: string;
  let other: string;
  let me: Extract<Actor, { userId: string }>;

  beforeAll(async () => {
    configureSupabase(URL!, KEY!);
    admin = createClient(URL!, KEY!, { auth: { persistSession: false } });
    S = await import("../src/server");
    H = await import("../src/handlers");
    const account = async (name: string) => {
      const made = await admin.auth.admin.createUser({ email: `trash-${name}-${run}@example.com`, password: `pw-${run}-Aa1!`, email_confirm: true });
      if (made.error) throw made.error;
      return made.data.user.id;
    };
    [owner, other] = [await account("a"), await account("b")];
    me = { kind: "user", userId: owner, name: "Person" };
  }, 30_000);

  afterAll(async () => {
    for (const id of [owner, other]) {
      if (!id) continue;
      await admin.schema("docs").from("documents").delete().eq("owner_id", id);
      await admin.schema("docs").from("vaults").delete().eq("owner_id", id);
      await admin.auth.admin.deleteUser(id);
    }
  });

  const session = (ownerId: string): Caller => ({ via: "session", ownerId, email: "p@example.com" });
  const call = (endpoint: typeof H.listTrashEndpoint, id: string, caller: Caller = session(owner), method = "POST") =>
    endpoint.handle(new Request("https://markbase.so/api/v1/x", { method, headers: { [CALLER_HEADER]: serializeCaller(caller) } }), { id });
  async function setup() {
    const vault = await S.createVault({ name: `Trash ${run}`, owner_id: owner });
    const write = async (title: string, path = `${title}.md`) => (await S.createDocument({ title, content: `${title} text`, owner_id: owner, by: me, vault_id: vault.id, path })).id;
    const trash = async (): Promise<VaultTrash> => (await call(H.listTrashEndpoint, vault.id, undefined, "GET")).json();
    const remove = (id: string) => call(H.deleteDocEndpoint, id, undefined, "DELETE");
    const restore = (id: string, caller?: Caller) => call(H.untrashDocEndpoint, id, caller);
    return { vault, write, trash, remove, restore };
  }

  it("lists what was deleted, newest first, and puts one back where it was with its tabs", async () => {
    const { write, trash, remove, restore } = await setup();
    expect(await trash()).toEqual({ docs: [], more: false });
    const [plan, notes] = [await write("Plan", "Work/Plan.md"), await write("Notes")];
    const tab = (await S.createTab(plan)).id;
    await remove(plan);
    await remove(notes);
    const { docs } = await trash();
    // The document and its tab went together: one entry.
    expect(docs.map((d) => [d.id, d.title, d.path, d.tab_of])).toEqual([[notes, "Notes", "Notes.md", null], [plan, "Plan", "Work/Plan.md", null]]);

    const res = await restore(plan);
    expect(res.status).toBe(200);
    expect((await res.json()).url).toContain(plan);
    expect(await S.getDocument(plan)).toMatchObject({ path: "Work/Plan.md", content: "Plan text" });
    expect(await S.getDocument(tab)).not.toBeNull();
    expect((await trash()).docs.map((d) => d.id)).toEqual([notes]);
    // It is not in the trash any more.
    expect((await restore(plan)).status).toBe(404);
  }, 60_000);

  it("puts a deleted tab back into its document, which comes along when it was deleted later", async () => {
    const { write, trash, remove, restore } = await setup();
    const doc = await write("Plan");
    const tab = (await S.createTab(doc)).id;
    await S.deleteDocument(tab);
    expect((await trash()).docs).toMatchObject([{ id: tab, tab_of: "Plan" }]);
    await restore(tab);
    expect((await trash()).docs).toEqual([]);

    await S.deleteDocument(tab);
    await remove(doc);
    // The document alone comes back without the tab a person had deleted before.
    await restore(doc);
    expect(await S.getDocument(tab)).toBeNull();
    await remove(doc);
    await restore(tab);
    expect(await S.getDocument(tab)).not.toBeNull();
    expect(await S.getDocument(doc)).not.toBeNull();
  }, 60_000);

  it("never shows or restores the dream's own files", async () => {
    const { vault, trash, restore } = await setup();
    const saved = await S.saveDreamPage(vault.id, { id: `p-${run}`, title: "Dreamt", content: "Quoted", path: "dream/Dreamt.md" });
    if (saved.outcome === "trashed") throw new Error("The file is in the trash.");
    await S.deleteDocument(saved.docId);
    expect((await trash()).docs).toEqual([]);
    expect((await restore(saved.docId)).status).toBe(404);
  }, 60_000);

  it("is the owner's alone, and an agent needs the access that deleting takes", async () => {
    const { vault, write, remove, restore } = await setup();
    const doc = await write("Mine");
    await remove(doc);
    expect((await call(H.listTrashEndpoint, vault.id, session(other), "GET")).status).toBe(403);
    expect((await restore(doc, session(other))).status).toBe(404);
    const agent = (capability: "editor" | "owner"): Caller => ({ via: "api_key", ownerId: owner, key: { id: crypto.randomUUID(), provider: "claude_code", capability } });
    expect((await call(H.listTrashEndpoint, vault.id, agent("editor"), "GET")).status).toBe(403);
    expect((await restore(doc, agent("editor"))).status).toBe(403);
    expect(await S.getDocument(doc)).toBeNull();
    expect((await restore(doc, agent("owner"))).status).toBe(200);
  }, 60_000);

  it("knows a file that comes back, and never brings back a page the dream removed", async () => {
    const { vault, write, remove } = await setup();
    const back = (path: string, content: string) => S.reviveForFile({ vaultId: vault.id, ownerId: owner, path, content });
    const plan = await write("Plan");
    await remove(plan);
    const page = { id: `r-${run}`, title: "Dreamt", content: "What it says", path: "dream/Dreamt.md" };
    await S.saveDreamPage(vault.id, page);
    expect(await S.deleteDreamPage(vault.id, page.id)).toBe(true);

    // The text on a computer that was off may be older than the page was.
    expect(await back("dream/Dreamt.md", "What it said before")).toBe("dream");
    // A copy somewhere else is a document of the person's own.
    expect(await back("Copy.md", "What it says")).toBeNull();
    expect(await back("Plan.md", "Plan text")).toMatchObject({ by: "content", doc: { id: plan, deleted_at: null } });
    expect(await back("Plan.md", "Plan text")).toBeNull();
  });
});
