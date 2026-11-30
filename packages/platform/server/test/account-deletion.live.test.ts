import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { configureSupabase } from "../src/supabase";
import { createApiKey, forgetVerifiedKeys, verifyApiKey } from "../src/api-keys";
import { recordUserAnalytics } from "../src/analytics/user-analytics-store";

// What deleting an account does to its rows (migration
// 20261130100000_account_deletion.sql), against a real Supabase: accounts are
// created and deleted through Supabase Auth's admin API, as the dashboard
// does. Runs only when SUPABASE_URL and SUPABASE_KEY (the secret key) are set;
// skips in plain CI.
//
//   credentials and access   go with the account (a key stops working)
//   content                  stays, and the account can't be deleted while it owns any
//   activity records         stay, with the account id they were made with

const URL = process.env.SUPABASE_URL;
const KEY = process.env.SUPABASE_KEY;

describe.skipIf(!URL || !KEY)("deleting an account (live)", () => {
  let admin: SupabaseClient;
  const run = Date.now().toString(36);
  const made: string[] = [];

  const newAccount = async (name: string) => {
    const { data, error } = await admin.auth.admin.createUser({
      email: `${name}-${run}@example.com`,
      password: `pw-${run}-${name}-Aa1!`,
      email_confirm: true,
    });
    if (error) throw error;
    made.push(data.user.id);
    return data.user;
  };
  const exists = async (id: string) => (await admin.auth.admin.getUserById(id)).data.user !== null;
  const count = async (schema: string, table: string, column: string, value: string) => {
    const { count: n, error } = await admin.schema(schema).from(table).select("*", { count: "exact", head: true }).eq(column, value);
    if (error) throw error;
    return n ?? 0;
  };

  beforeAll(() => {
    configureSupabase(URL!, KEY!);
    admin = createClient(URL!, KEY!, { auth: { persistSession: false } });
  });

  afterAll(async () => {
    for (const id of made) {
      await admin.schema("docs").from("documents").delete().eq("owner_id", id);
      await admin.schema("docs").from("vaults").delete().eq("owner_id", id);
      await admin.auth.admin.deleteUser(id);
    }
  });

  it("takes the account's keys and access with it, so its key stops working", async () => {
    const owner = await newAccount("owner");
    const gone = await newAccount("gone");
    const { token } = await admin.schema("docs").from("vaults").insert({ name: `v-${run}`, owner_id: owner.id }).select("id").single()
      .then(async ({ data: vault }) => {
        const { data: doc } = await admin.schema("docs").from("documents")
          .insert({ title: "Shared", doc_json: {}, owner_id: owner.id, vault_id: vault!.id }).select("id").single();
        await admin.schema("docs").from("members").insert({ doc_id: doc!.id, user_id: gone.id, capability: "editor" });
        return createApiKey({ name: "Markbase Desktop", ownerId: gone.id, ownerEmail: gone.email!, provider: "unknown" });
      });
    forgetVerifiedKeys();
    expect(await verifyApiKey(token)).not.toBeNull();
    expect(await count("docs", "members", "user_id", gone.id)).toBe(1);

    const { error } = await admin.auth.admin.deleteUser(gone.id);
    expect(error).toBeNull();

    forgetVerifiedKeys();
    expect(await verifyApiKey(token)).toBeNull();
    expect(await count("public", "api_keys", "owner_id", gone.id)).toBe(0);
    expect(await count("docs", "members", "user_id", gone.id)).toBe(0);
    // The document they were a member of is the owner's, and stays.
    expect(await count("docs", "documents", "owner_id", owner.id)).toBe(1);
  });

  it("refuses to delete an account that still owns documents, and allows it once they're gone", async () => {
    const author = await newAccount("author");
    const { data: vault } = await admin.schema("docs").from("vaults").insert({ name: `v-${run}`, owner_id: author.id }).select("id").single();
    await admin.schema("docs").from("documents").insert({ title: "Runbook", doc_json: {}, owner_id: author.id, vault_id: vault!.id });

    const refused = await admin.auth.admin.deleteUser(author.id);
    expect(refused.error).not.toBeNull();
    expect(await exists(author.id)).toBe(true);
    expect(await count("docs", "documents", "owner_id", author.id)).toBe(1);

    // Handled first (here: removed), then the account can go.
    await admin.schema("docs").from("vaults").delete().eq("owner_id", author.id);
    expect((await admin.auth.admin.deleteUser(author.id)).error).toBeNull();
    expect(await exists(author.id)).toBe(false);
  });

  it("keeps an account's activity records after it is deleted, and records events for an id that no longer exists", async () => {
    const actor = await newAccount("actor");
    const event = (ownerId: string) => ({
      ownerId,
      actor: { kind: "person" as const },
      channel: "api" as const,
      action: "docs_readDoc",
      outcome: "success" as const,
    });
    expect(await recordUserAnalytics(event(actor.id))).toBe(true);
    expect((await admin.auth.admin.deleteUser(actor.id)).error).toBeNull();
    expect(await count("public", "user_analytics_events", "owner_id", actor.id)).toBe(1);

    // What production logged 938 times a day: an event for a deleted account. Now it is just recorded.
    expect(await recordUserAnalytics(event(actor.id))).toBe(true);
    expect(await count("public", "user_analytics_events", "owner_id", actor.id)).toBe(2);
    await admin.from("user_analytics_events").delete().eq("owner_id", actor.id);
  });
});
