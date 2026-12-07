import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { configureSupabase } from "@markbase/server/supabase";
import { CALLER_HEADER, serializeCaller, type Caller } from "@markbase/shared/auth";
import type { ModelMessage, Verdict } from "@markbase/shared/docs";
import type { Json } from "@markbase/shared/json";
import type { FindingView } from "../src/server/findings";

// Milestone 1 of the findings pipeline (docs/findings-pipeline.md), against a
// real Supabase: the migration's tables, the store, the scan, the endpoints,
// and real documents with real history. Only the model is scripted, so what
// is checked is everything Markbase does with its answers. Runs only when a
// Supabase is configured (`supabase start`, then SUPABASE_URL and
// SUPABASE_KEY, the secret key); skips in plain CI.

const URL = process.env.SUPABASE_URL;
const KEY = process.env.SUPABASE_KEY;

describe.skipIf(!URL || !KEY)("findings, milestone 1, against a real Supabase (live)", () => {
  let admin: SupabaseClient;
  let jessie: string;
  let vault: string;
  const made: string[] = [];
  const run = Date.now().toString(36);

  let H: typeof import("../src/handlers");
  let S: typeof import("../src/server");

  const J = () => ({ via: "session", ownerId: jessie, email: `jessie-${run}@example.com` }) as Caller;
  const CLAUDE = () => ({ via: "api_key", ownerId: jessie, key: { id: `key-${run}`, provider: "claude_code", capability: null } }) as Caller;

  type Ep = { handle: (req: Request, params: Record<string, string>) => Promise<Response> };
  async function call(ep: Ep, caller: Caller, opts: { id?: string; query?: string; body?: { [key: string]: string } } = {}) {
    const req = new Request(`https://markbase.local/api/v1/x${opts.query ?? ""}`, {
      method: opts.body === undefined ? "GET" : "POST",
      headers: { [CALLER_HEADER]: serializeCaller(caller), "content-type": "application/json" },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    });
    const res = await ep.handle(req, opts.id ? { id: opts.id } : {});
    return { status: res.status, body: await res.json() };
  }

  /** What the model reads out of each document, by title, and the verdicts it gives next. */
  const says = new Map<string, { subject: string; value: string; quote: string }[]>();
  let verdicts: Verdict[][] = [];
  let questions = 0;
  const ask = async (messages: ModelMessage[]): Promise<Json | null> => {
    questions++;
    if (messages[0].content.startsWith("You read")) {
      const title = messages[1].content.split("\n")[0].replace("Document: ", "");
      return { claims: says.get(title) ?? [] };
    }
    const pairs = messages[1].content.split("Pair ").length - 1;
    const next = verdicts.shift() ?? Array.from({ length: pairs }, () => "conflicts" as Verdict);
    return { verdicts: next.map((verdict, i) => ({ pair: i + 1, verdict })) };
  };

  const scan = () =>
    S.scanVault({ store: S.findingsStore, readDoc: S.readDocForScan, ask, now: () => Date.now() }, vault, { ...S.DEFAULT_LIMITS, deadline: Date.now() + 60_000 });

  async function create(caller: Caller, title: string, content: string, claims: [string, string][]): Promise<string> {
    says.set(title, claims.map(([subject, value]) => ({ subject, value, quote: `${subject}: ${value}` })));
    const { status, body } = await call(H.createDocEndpoint, caller, { body: { title, content, vault_id: vault } });
    expect(status, JSON.stringify(body)).toBe(201);
    made.push(body.doc.id);
    return body.doc.id;
  }
  const findings = async (id: string) => ((await call(H.docFindingsEndpoint, J(), { id })).body.findings as FindingView[]).map((f) => f.kind).sort();

  beforeAll(async () => {
    configureSupabase(URL!, KEY!);
    admin = createClient(URL!, KEY!, { auth: { persistSession: false } });
    const { data: user, error: userError } = await admin.auth.admin.createUser({
      email: `jessie-${run}@example.com`,
      password: `pw-${run}-Aa1!`,
      email_confirm: true,
      user_metadata: { display_name: "Jessie" },
    });
    if (userError) throw userError;
    jessie = user.user.id;
    H = await import("../src/handlers");
    S = await import("../src/server");
    const { data, error } = await admin.schema("docs").from("vaults").insert({ name: `Findings ${run}`, owner_id: jessie }).select("id").single();
    if (error) throw error;
    vault = data.id;
  }, 30_000);

  afterAll(async () => {
    if (!admin) return;
    if (made.length) await admin.schema("docs").from("documents").delete().in("id", made);
    if (jessie) {
      await admin.schema("docs").from("vaults").delete().eq("owner_id", jessie);
      await admin.auth.admin.deleteUser(jessie);
    }
  });

  let pricing: string;
  let launch: string;

  it("1. a new document appears under unchecked within one scan", async () => {
    pricing = await create(CLAUDE(), "Pricing", "# Pricing\n\nPro is $29 a month.\n", [["Pro monthly price", "$29"]]);
    const report = await scan();
    expect(report).toMatchObject({ busy: false, taken: 1, processed: 1, failed: 0 });
    expect(await findings(pricing)).toEqual(["unchecked"]);
  });

  it("2. two documents stating different prices make one conflict with both quotes, and a third joins it", async () => {
    launch = await create(CLAUDE(), "Launch plan", "# Launch plan\n\nPro launches at $39.\n", [["Pro launch price", "$39"]]);
    await scan();
    const { body } = await call(H.listFindingsEndpoint, J(), { query: `?vault=${vault}` });
    const conflicts = (body.findings as FindingView[]).filter((f) => f.kind === "conflict");
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].evidence.map((e) => e.title).sort()).toEqual(["Launch plan", "Pricing"]);
    expect(conflicts[0].evidence.map((e) => e.quote).sort()).toEqual(["Pro launch price: $39", "Pro monthly price: $29"]);

    const faq = await create(CLAUDE(), "FAQ", "# FAQ\n\nPro costs $39 per month.\n", [["Pro monthly price", "$39"]]);
    verdicts = [["conflicts", "agrees"]];
    await scan();
    const again = ((await call(H.listFindingsEndpoint, J(), { query: `?vault=${vault}` })).body.findings as FindingView[]).filter((f) => f.kind === "conflict");
    expect(again).toHaveLength(1);
    expect(again[0].evidence.map((e) => e.title).sort()).toEqual(["FAQ", "Launch plan", "Pricing"]);
    expect(await findings(faq)).toEqual(["conflict", "unchecked"]);
  });

  it("3. a newer decision makes the older document outdated, not conflicted", async () => {
    const old = await create(CLAUDE(), "Trial 2025", "---\nstatus: deprecated\n---\n\nTrials last 7 days.\n", [["Trial length", "7 days"]]);
    await scan();
    await create(CLAUDE(), "Trial", "Trials last 14 days.\n", [["Trial length", "14 days"]]);
    verdicts = [["supersedes"]];
    await scan();
    expect(await findings(old)).toEqual(["outdated", "unchecked"]);
  });

  it("4. editing the losing passage clears the finding on the next scan", async () => {
    says.set("Launch plan", [["Pro launch price", "$29"]].map(([subject, value]) => ({ subject, value, quote: `${subject}: ${value}` })));
    const edit = await call(H.editDocEndpoint, CLAUDE(), { id: launch, body: { quote: "Pro launches at $39.", insert: "Pro launches at $29." } });
    expect(edit.status, JSON.stringify(edit.body)).toBe(200);
    verdicts = [["agrees", "conflicts"]];
    await scan();
    expect(await findings(launch)).toContain("unchecked");
    // Pricing and FAQ still disagree; Launch plan is no longer a side.
    const conflict = ((await call(H.docFindingsEndpoint, J(), { id: pricing })).body.findings as FindingView[]).find((f) => f.kind === "conflict");
    expect(conflict?.evidence.map((e) => e.title).sort()).not.toContain("Launch plan");
  });

  it("5. a second scan with nothing changed asks the model nothing", async () => {
    questions = 0;
    expect(await scan()).toMatchObject({ taken: 0, processed: 0, asked: 0 });
    expect(questions).toBe(0);
  });

  it("6. confirming a document takes it out of unchecked, and a later agent edit puts it back", async () => {
    const verified = await call(H.verifyDocEndpoint, J(), { id: pricing, body: {} });
    expect(verified.status, JSON.stringify(verified.body)).toBe(200);
    expect(await findings(pricing)).not.toContain("unchecked");

    says.set("Pricing", [{ subject: "Pro monthly price", value: "$29", quote: "Pro monthly price: $29" }]);
    await call(H.editDocEndpoint, CLAUDE(), { id: pricing, body: { quote: "Pro is $29 a month.", insert: "Pro is $29 a month, billed yearly." } });
    await scan();
    expect(await findings(pricing)).toContain("unchecked");
  });
});
