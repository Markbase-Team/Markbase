import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { configureSupabase } from "@markbase/server/supabase";
import { TOUR_DOC_PATH, listCommentThreads } from "@markbase/shared/docs";

// A new account's first documents, against a real Supabase: the conflict they
// arrive with is one a person can settle though no dream has run, and the
// agent's comment is in the document. Runs only when SUPABASE_URL and
// SUPABASE_KEY are set; skips in plain CI.

const { SUPABASE_URL: URL, SUPABASE_KEY: KEY } = process.env;

describe.skipIf(!URL || !KEY)("a new account's first documents (live)", () => {
  const run = Date.now().toString(36);
  let admin: SupabaseClient;
  let S: typeof import("../src/server");
  let C: typeof import("../src/server/conflicts");
  let owner: string;

  beforeAll(async () => {
    configureSupabase(URL!, KEY!);
    admin = createClient(URL!, KEY!, { auth: { persistSession: false } });
    S = await import("../src/server");
    C = await import("../src/server/conflicts");
    const account = await admin.auth.admin.createUser({ email: `first-${run}@example.com`, password: `pw-${run}-Aa1!`, email_confirm: true });
    if (account.error) throw account.error;
    owner = account.data.user.id;
  }, 30_000);

  afterAll(async () => {
    if (!owner) return;
    await admin.schema("docs").from("documents").delete().eq("owner_id", owner);
    await admin.schema("docs").from("vaults").delete().eq("owner_id", owner);
    await admin.auth.admin.deleteUser(owner);
  });

  it("arrive with the conflict and the comment, once however often it is asked for", async () => {
    const { vault, created } = await S.ensureFirstVault(owner);
    expect(created).toBe(true);
    expect(await S.ensureFirstVault(owner)).toMatchObject({ created: false, vault: { id: vault.id } });
    const { data, error } = await admin.schema("docs").from("documents").select("id, path").eq("vault_id", vault.id);
    if (error) throw error;
    expect(data).toHaveLength(2);
    const tour = data.find((d) => d.path === TOUR_DOC_PATH)!;
    for (const d of data) expect(await C.conflictsOf(d.id)).toHaveLength(1);
    const threads = await S.readDocCrdt(tour.id, "", listCommentThreads);
    expect(threads).toHaveLength(1);
    expect(threads[0]).toMatchObject({ agent: true, authorName: "Markbase's Claude" });
    expect(threads[0].range).not.toBeNull();
    // The edit the agent keeps for the tour: made once.
    const doc = (await S.getDocument(tour.id))!;
    expect(await S.playWelcomeEdit(doc)).toBe(true);
    expect(await S.playWelcomeEdit(doc)).toBe(false);
  }, 60_000);
});
