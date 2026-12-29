import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { CALLER_HEADER, serializeCaller, type Caller } from "@markbase/shared/auth";
import { CONTEXT_REQUEST_HEADER, SYNC_REQUEST_HEADER } from "@markbase/shared/analytics/user-analytics";
import { configureSupabase } from "@markbase/server/supabase";

// What is kept of an agent's search, and for whom, against a real Supabase.
// Runs only when SUPABASE_URL and SUPABASE_KEY are set.

const { SUPABASE_URL: URL, SUPABASE_KEY: KEY } = process.env;
let dreams = true;
vi.mock("../src/server/dream-runs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/dream-runs")>()),
  dreamsOnFor: async () => dreams,
}));

describe.skipIf(!URL || !KEY)("what agents search for (live)", () => {
  const run = Date.now().toString(36);
  let admin: SupabaseClient;
  let S: typeof import("../src/server");
  let H: typeof import("../src/handlers/history");
  let owner: string;
  const kept = () => admin.schema("docs").from("agent_searches");

  beforeAll(async () => {
    configureSupabase(URL!, KEY!);
    admin = createClient(URL!, KEY!, { auth: { persistSession: false } });
    [S, H] = await Promise.all([import("../src/server"), import("../src/handlers/history")]);
    const account = await admin.auth.admin.createUser({ email: `searches-${run}@example.com`, password: `pw-${run}-Aa1!`, email_confirm: true });
    if (account.error) throw account.error;
    owner = account.data.user.id;
  }, 30_000);

  afterAll(async () => {
    if (!owner) return;
    await admin.schema("docs").from("documents").delete().eq("owner_id", owner);
    await admin.schema("docs").from("vaults").delete().eq("owner_id", owner);
    await admin.auth.admin.deleteUser(owner);
  });

  it("keeps them for the vaults they are about, for 30 days, and only an agent's", async () => {
    const [work, home, team] = [await S.createVault({ name: "Work", owner_id: owner }), await S.createVault({ name: "Home", owner_id: owner }), await S.createVault({ name: "Team", owner_id: owner })];
    await admin.schema("docs").from("vaults").update({ kind: "team" }).eq("id", team.id);
    const by = { kind: "user" as const, userId: owner, name: "Person" };
    for (const v of [work, team]) await S.createDocument({ title: "Plan", content: `Rockets ${run}`, owner_id: owner, by, vault_id: v.id, path: "Knowledge/Plan.md" });
    const search = async (q: string, more = "", headers: Record<string, string> = {}, caller?: Caller) => {
      const agent: Caller = { via: "api_key", ownerId: owner, key: { id: crypto.randomUUID(), provider: "claude_code", capability: null } };
      const res = await H.searchDocsEndpoint.handle(new Request(`https://markbase.so/api/v1/docs/search?q=${encodeURIComponent(q)}${more}`, { headers: { [CALLER_HEADER]: serializeCaller(caller ?? agent), ...headers } }), {});
      expect(res.status).toBe(200);
      return ((await res.json()) as { hits: object[] }).hits.length;
    };

    // Found in two vaults, and kept for the one that is not a team's.
    expect(await search(`Rockets ${run}`)).toBe(2);
    expect(await search(`rockets  ${run}`, `&vault=${work.id}`)).toBe(1);
    expect(await search("backup policy")).toBe(0);
    expect(await search("only at home", `&vault=${home.id}`)).toBe(0);
    const [ofWork, ofHome] = [
      [{ words: "backup policy", days: 1, found: false }, { words: `rockets ${run}`, days: 1, found: true }],
      [{ words: "only at home", days: 1, found: false }, { words: "backup policy", days: 1, found: false }],
    ];
    expect(await S.searchesOf(work.id)).toEqual(ofWork);
    expect(await S.searchesOf(home.id)).toEqual(ofHome);

    // Nobody's but an agent's, and none that is empty, too long, or of what others shared.
    await search("nope", "", {}, { via: "session", ownerId: owner, email: "o@example.com" });
    await search("nope", "", {}, { via: "api_key", ownerId: owner, key: { id: crypto.randomUUID(), provider: "unknown", capability: null } });
    await search("nope", "", { [CONTEXT_REQUEST_HEADER]: "1" });
    await search("nope", "", { [SYNC_REQUEST_HEADER]: "1" });
    await search("nope", "&scope=shared");
    await search("nope", `&vault=${team.id}`);
    await search(" ");
    await search("x".repeat(201));
    dreams = false;
    await search("nope");
    dreams = true;
    expect(await S.searchesOf(work.id)).toEqual(ofWork);
    expect((await kept().select("id").eq("vault_id", team.id)).data).toEqual([]);

    // On more days counts for more, and what is over 30 days old is gone.
    const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    const row = { vault_id: work.id, searched_by: owner, found: false };
    const { error } = await kept().insert([{ ...row, words: "On call", created_at: ago(2) }, { ...row, words: "on call", created_at: ago(3) }, { ...row, words: "old", created_at: ago(31) }]);
    expect(error).toBeNull();
    expect((await S.searchesOf(work.id)).map((s) => [s.words, s.days])).toEqual([["On call", 2], ["backup policy", 1], [`rockets ${run}`, 1]]);
    expect((await kept().select("id").eq("words", "old").eq("vault_id", work.id)).data).toHaveLength(1);
    await S.forgetOldSearches();
    expect((await kept().select("words").eq("vault_id", work.id)).data).toHaveLength(5);

    // A vault that became a team's keeps none of it from before.
    await admin.schema("docs").from("vaults").update({ kind: "team" }).eq("id", work.id);
    expect(await S.searchesOf(work.id)).toEqual([]);
    await S.forgetOldSearches();
    expect((await kept().select("words").eq("vault_id", work.id)).data).toEqual([]);
    expect(await S.searchesOf(home.id)).toEqual(ofHome);

    // A search goes on when it cannot be noted.
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await S.noteSearch("not-an-id", "words", null, []);
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  }, 60_000);
});
