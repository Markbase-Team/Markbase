import { beforeEach, describe, expect, it } from "vitest";
import { lastMeaningfulChange, type Confirmation, type ExtractedStatement, type ModelMessage, type Verdict, type VersionText } from "@markbase/shared/docs";
import type { Json } from "@markbase/shared/json";
import { DEFAULT_LIMITS, ModelDown, recordFlag, scanVault, scanVaults, type ScanDeps, type ScanLimits, type ScannedDoc } from "../src/server/doc-flags-scan";
import { memoryDocFlagsStore } from "./helpers/memory-doc-flags-store";

// The hourly scan's rules, with the tables held in memory and the model
// scripted: what a changed document turns into, and what it costs.

const VAULT = "v1";
const T0 = Date.parse("2026-12-07T10:00:00.000Z");

interface WorldDoc {
  title: string;
  text: string;
  version: number;
  updatedAt: string;
  versions: VersionText[];
  confirmations: Confirmation[];
  /** What the model reads out of it. */
  statements: ExtractedStatement[];
}

let mem: ReturnType<typeof memoryDocFlagsStore>;
let docs: Map<string, WorldDoc>;
let clock: number;
/** The verdicts the judge gives next, one list per call; none left: every pair conflicts. */
let verdicts: Verdict[][];
let asked: ModelMessage[][];
/** Calls the model does not answer. */
let silent: { extract: boolean; judge: boolean };
/** Set: the model cannot be asked at all. */
let down: "refused" | "unreachable" | null;
let limits: ScanLimits;

const statement = (subject: string, value: string): ExtractedStatement => ({ subject, value, quote: `${subject} is ${value}.` });

/** Put a document in the vault, or change it: its version moves and its change is dated. */
function write(id: string, title: string, text: string, statements: ExtractedStatement[], by: { agents?: string[]; author?: string } = { agents: ["claude"] }) {
  clock += 60_000;
  const prior = docs.get(id);
  const version = (prior?.version ?? -1) + 1;
  const updatedAt = new Date(clock).toISOString();
  docs.set(id, {
    title,
    text,
    version,
    updatedAt,
    versions: [...(prior?.versions ?? []), { at: clock, content: text, ...by }],
    confirmations: prior?.confirmations ?? [],
    statements,
  });
  mem.state.docs = mem.state.docs.filter((d) => d.id !== id).concat([{ id, title, version, updated_at: updatedAt, vault_id: VAULT }]);
}

const deps = (): ScanDeps => ({
  store: mem.store,
  async readDoc(id): Promise<ScannedDoc | null> {
    const d = docs.get(id);
    return d ? { id, title: d.title, markdown: d.text, changed: lastMeaningfulChange(d.versions), confirmations: d.confirmations } : null;
  },
  async ask(messages): Promise<Json | null> {
    if (down) throw new ModelDown(down);
    asked.push(messages);
    if (messages[0].content.startsWith("You read")) {
      if (silent.extract) return null;
      const title = messages[1].content.split("\n")[0].replace("Document: ", "");
      const doc = [...docs.values()].find((d) => d.title === title);
      return { statements: doc?.statements ?? [] };
    }
    if (silent.judge) return null;
    const pairs = messages[1].content.split("Pair ").length - 1;
    const next = verdicts.shift() ?? Array.from({ length: pairs }, () => "conflicts" as Verdict);
    return { verdicts: next.map((verdict, i) => ({ pair: i + 1, verdict })) };
  },
  now: () => clock,
});

const scan = () => {
  clock += 60_000;
  return scanVault(deps(), VAULT, { ...limits, deadline: limits.deadline || clock + 600_000 });
};
const open = (kind: string) => mem.state.flags.filter((f) => f.kind === kind && f.status === "open");
const sides = (flagId: string) => mem.state.evidence.filter((e) => e.flag_id === flagId).map((e) => `${e.role}:${e.doc_id}`).sort();

beforeEach(() => {
  mem = memoryDocFlagsStore();
  mem.state.vaults = [VAULT];
  docs = new Map();
  clock = T0;
  verdicts = [];
  asked = [];
  silent = { extract: false, judge: false };
  down = null;
  limits = { ...DEFAULT_LIMITS, deadline: 0 };
});

describe("a new document", () => {
  it("sits under unchecked, and costs one question", async () => {
    write("pricing", "Pricing", "Pro is $29 a month.", [statement("Pro monthly price", "$29")]);
    const report = await scan();

    expect(report).toEqual({ vaultId: VAULT, busy: false, taken: 1, processed: 1, skipped: 0, failed: 0, asked: 1 });
    expect(open("unchecked")).toHaveLength(1);
    expect(open("unchecked")[0].how).toContain("written by claude");
    expect(sides(open("unchecked")[0].id)).toEqual(["subject:pricing"]);
    expect(mem.state.statements.map((c) => [c.fact_key, c.value, c.as_of])).toEqual([["pro.monthly.price", "$29", new Date(T0 + 60_000).toISOString()]]);
  });

  it("dates its statements by the signal when it has no history", async () => {
    write("pricing", "Pricing", "Pro is $29 a month.", [statement("Pro monthly price", "$29")]);
    docs.get("pricing")!.versions = [];
    await scan();
    expect(mem.state.statements[0].as_of).toBe(docs.get("pricing")!.updatedAt);
    expect(open("unchecked")[0].how).toContain("nobody on record");
  });

  it("is not asked about again when nothing changed", async () => {
    write("pricing", "Pricing", "Pro is $29 a month.", [statement("Pro monthly price", "$29")]);
    await scan();
    asked = [];
    expect(await scan()).toMatchObject({ taken: 0, processed: 0, asked: 0 });
    expect(asked).toHaveLength(0);
  });

  it("with nothing to say is asked nothing", async () => {
    write("empty", "Empty", "---\nstatus: draft\n---\n", []);
    expect(await scan()).toMatchObject({ processed: 1, asked: 0 });
    expect(mem.state.statements).toHaveLength(0);
  });
});

describe("two documents that disagree", () => {
  beforeEach(async () => {
    write("pricing", "Pricing", "Pro is $29 a month.", [statement("Pro monthly price", "$29")]);
    await scan();
    write("launch", "Launch plan", "Pro launches at $39.", [statement("Pro launch price", "$39")]);
  });

  it("make one conflict with both sides, under one key", async () => {
    const report = await scan();
    expect(report.asked).toBe(2);
    expect(open("conflict")).toHaveLength(1);
    expect(open("conflict")[0].fact_key).toBe("pro.monthly.price");
    expect(sides(open("conflict")[0].id)).toEqual(["side:launch", "side:pricing"]);
    expect(mem.state.statements.filter((c) => c.retired_at === null).map((c) => c.fact_key)).toEqual(["pro.monthly.price", "pro.monthly.price"]);
  });

  it("are joined by a third that restates one side", async () => {
    await scan();
    write("faq", "FAQ", "Pro costs $39 per month.", [statement("Pro monthly price", "$39")]);
    // Against pricing ($29) it conflicts; against launch ($39) it agrees.
    verdicts = [["conflicts", "agrees"]];
    await scan();
    expect(open("conflict")).toHaveLength(1);
    expect(sides(open("conflict")[0].id)).toEqual(["side:faq", "side:launch", "side:pricing"]);
  });

  it("stop conflicting when the losing passage is edited", async () => {
    await scan();
    write("launch", "Launch plan", "Pro launches at $29.", [statement("Pro launch price", "$29")]);
    verdicts = [["agrees"]];
    await scan();
    expect(open("conflict")).toHaveLength(0);
    expect(mem.state.flags.find((f) => f.kind === "conflict")).toMatchObject({ status: "resolved", resolved_by: "markbase", resolution: { auto: true, reason: "Only one document still states it." } });
  });

  it("stay in conflict between the others when one of three is edited", async () => {
    await scan();
    write("faq", "FAQ", "Pro costs $39 per month.", [statement("Pro monthly price", "$39")]);
    verdicts = [["conflicts", "agrees"]];
    await scan();
    write("faq", "FAQ", "See the pricing page.", []);
    await scan();
    expect(open("conflict")).toHaveLength(1);
    expect(sides(open("conflict")[0].id)).toEqual(["side:launch", "side:pricing"]);
  });

  it("are left alone when the judge says the statements are unrelated", async () => {
    verdicts = [["unrelated"]];
    await scan();
    expect(open("conflict")).toHaveLength(0);
    expect(mem.state.statements.at(-1)?.fact_key).toBe("pro.launch.price");
  });

  it("stay dismissed while their sides say the same, and come back when one changes", async () => {
    await scan();
    const flag = open("conflict")[0];
    await mem.store.updateFlag(flag.id, { status: "dismissed", updated_at: "now" });

    // Other text in the document changed; the statement did not.
    write("launch", "Launch plan", "Pro launches at $39. We ship in March.", [statement("Pro launch price", "$39")]);
    await scan();
    expect(mem.state.flags.find((f) => f.id === flag.id)?.status).toBe("dismissed");

    write("launch", "Launch plan", "Pro launches at $49.", [statement("Pro launch price", "$49")]);
    await scan();
    expect(mem.state.flags.find((f) => f.id === flag.id)?.status).toBe("open");
    expect(mem.state.flags.find((f) => f.id === flag.id)?.how).toContain("$49");
  });
});

describe("a newer decision", () => {
  beforeEach(async () => {
    write("old", "Pricing 2025", "---\nstatus: deprecated\n---\nPro is $19 a month.", [statement("Pro monthly price", "$19")]);
    await scan();
    write("new", "Pricing", "Pro is $29 a month.", [statement("Pro monthly price", "$29")]);
    verdicts = [["supersedes"]];
    await scan();
  });

  it("makes the older document outdated, not conflicted", () => {
    expect(open("conflict")).toHaveLength(0);
    expect(open("outdated")).toHaveLength(1);
    expect(sides(open("outdated")[0].id)).toEqual(["cause:new", "outdated:old"]);
    expect(asked.at(-1)?.[1].content).toContain("document marked deprecated");
  });

  it("is over once the older document no longer says it", async () => {
    write("old", "Pricing 2025", "---\nstatus: deprecated\n---\nSee Pricing.", []);
    await scan();
    expect(open("outdated")).toHaveLength(0);
    expect(mem.state.flags.find((f) => f.kind === "outdated")?.resolution).toEqual({ auto: true, reason: "The document no longer says it." });
  });
});

describe("unchecked", () => {
  it("is not raised for text a person confirmed, and is settled when one does", async () => {
    write("a", "A", "Seats are 5.", [statement("Seat limit", "5")]);
    await scan();
    expect(open("unchecked")).toHaveLength(1);

    // Confirmed, then only re-wrapped: no question, and the flag is settled.
    docs.get("a")!.confirmations = [{ by: "human:u1", at: new Date(clock).toISOString() }];
    write("a", "A", "Seats   are 5.", [statement("Seat limit", "5")]);
    asked = [];
    expect(await scan()).toMatchObject({ skipped: 1, processed: 0, asked: 0 });
    expect(open("unchecked")).toHaveLength(0);

    // Confirmed from the start: never raised.
    write("b", "B", "Trials are 14 days.", [statement("Trial length", "14 days")]);
    docs.get("b")!.confirmations = [{ by: "human:u1", at: new Date(clock + 1).toISOString() }];
    await scan();
    expect(mem.state.flags.filter((f) => f.fact_key === "doc:b")).toHaveLength(0);
  });

  it("comes back when an agent changes confirmed text", async () => {
    write("a", "A", "Seats are 5.", [statement("Seat limit", "5")]);
    docs.get("a")!.confirmations = [{ by: "human:u1", at: new Date(clock + 1).toISOString() }];
    await scan();
    expect(open("unchecked")).toHaveLength(0);

    write("a", "A", "Seats are 10.", [statement("Seat limit", "10")]);
    await scan();
    expect(open("unchecked")).toHaveLength(1);

    // Settled by a person, then changed again: the same flag reopens.
    await mem.store.updateFlag(open("unchecked")[0].id, { status: "resolved", updated_at: "now" });
    write("a", "A", "Seats are 20.", [statement("Seat limit", "20")]);
    await scan();
    expect(mem.state.flags.filter((f) => f.kind === "unchecked")).toHaveLength(1);
    expect(open("unchecked")).toHaveLength(1);
  });
});

describe("a document deleted before it was scanned", () => {
  it("is skipped, and what it said stands against nobody", async () => {
    write("pricing", "Pricing", "Pro is $29 a month.", [statement("Pro monthly price", "$29")]);
    await scan();
    write("launch", "Launch plan", "Pro launches at $39.", [statement("Pro launch price", "$39")]);
    await scan();
    expect(open("conflict")).toHaveLength(1);

    write("launch", "Launch plan", "Pro launches at $39!", []);
    docs.delete("launch");
    expect(await scan()).toMatchObject({ skipped: 1, asked: 0 });
    expect(open("conflict")).toHaveLength(0);
    expect(mem.state.statements.filter((c) => c.doc_id === "launch" && c.retired_at === null)).toHaveLength(0);
  });

  it("reads as untitled to a document it is compared with", async () => {
    write("pricing", "Pricing", "Pro is $29 a month.", [statement("Pro monthly price", "$29")]);
    await scan();
    docs.delete("pricing");
    write("launch", "Launch plan", "Pro launches at $39.", [statement("Pro launch price", "$39")]);
    await scan();
    expect(open("conflict")[0].how).toContain('"Untitled" says $29');
  });
});

describe("limits", () => {
  it("compares a document with at most forty known statements at once", async () => {
    for (let i = 0; i < 5; i++) write(`k${i}`, `Known ${i}`, `Alpha is ${i}.`, [statement("alpha setting", String(i))]);
    await scan();
    write("big", "Big", "Many alphas.", Array.from({ length: 9 }, (_, i) => statement(`alpha part${i}`, `x${i}`)));
    verdicts = [Array.from({ length: 40 }, () => "unrelated" as Verdict)];
    await scan();
    expect((asked.at(-1)?.[1].content ?? "").split("Pair ").length - 1).toBe(40);
  });

  it("leaves what it has no time for pending", async () => {
    write("a", "A", "Seats are 5.", [statement("Seat limit", "5")]);
    limits = { ...limits, deadline: T0 };
    expect(await scan()).toMatchObject({ taken: 1, processed: 0, asked: 0 });
    expect(mem.state.signals[0].state).toBe("pending");
  });

  it("does nothing while another scan holds the vault", async () => {
    write("a", "A", "Seats are 5.", [statement("Seat limit", "5")]);
    await mem.store.lock(VAULT, "vault", new Date(clock).toISOString(), new Date(clock + 3_600_000).toISOString());
    expect(await scan()).toMatchObject({ busy: true, taken: 0 });
  });

  it("skips a signal that is not a document", async () => {
    await mem.store.addSignals([{ vault_id: VAULT, source: "vault", kind: "note", external_id: "x", at: new Date(T0).toISOString(), actor: "markbase", title: null, doc_id: null }]);
    expect(await scan()).toMatchObject({ skipped: 1 });
  });
});

describe("when the model does not answer", () => {
  it("tries the document again next time, and gives up after three", async () => {
    write("a", "A", "Seats are 5.", [statement("Seat limit", "5")]);
    silent.extract = true;
    expect(await scan()).toMatchObject({ failed: 1, processed: 0 });
    expect(mem.state.signals[0]).toMatchObject({ state: "pending", attempts: 1, last_error: "The model did not answer when asked for the document's statements." });
    await scan();
    await scan();
    expect(mem.state.signals[0]).toMatchObject({ state: "failed", attempts: 3 });
    expect(await scan()).toMatchObject({ failed: 0, processed: 0 });
  });

  it("does not guess a comparison", async () => {
    write("pricing", "Pricing", "Pro is $29 a month.", [statement("Pro monthly price", "$29")]);
    await scan();
    write("launch", "Launch plan", "Pro launches at $39.", [statement("Pro launch price", "$39")]);
    silent.judge = true;
    expect(await scan()).toMatchObject({ failed: 1 });
    expect(open("conflict")).toHaveLength(0);
    expect(mem.state.signals.at(-1)?.last_error).toBe("The model did not answer when asked to compare the statements.");
  });
});

describe("when the model cannot be asked", () => {
  it("stops, and the documents keep their tries for when it is back", async () => {
    write("a", "A", "Seats are 5.", [statement("Seat limit", "5")]);
    write("b", "B", "Trials last 7 days.", [statement("Trial length", "7 days")]);
    down = "refused";
    for (let i = 0; i < 4; i++) expect(await scan()).toMatchObject({ failed: 0, processed: 0, asked: 0, modelDown: "refused" });
    expect(mem.state.signals.map((s) => [s.state, s.attempts])).toEqual([["pending", 0], ["pending", 0]]);
    expect(mem.state.cursors.get(`${VAULT}/vault`)).toMatchObject({ locked_until: null, last_error: null });

    down = null;
    const report = await scan();
    expect(report).toMatchObject({ processed: 2, failed: 0 });
    expect(report.modelDown).toBeUndefined();
  });

  it("says which way it is down", () => {
    expect(new ModelDown("refused").message).toBe("The model refused the key it was asked with.");
    expect(new ModelDown("unreachable").message).toBe("The model could not be reached.");
  });
});

describe("recordFlag", () => {
  it("keeps one flag per fact and reopens it only for new sides", async () => {
    const plan = { kind: "conflict" as const, factKey: "k", how: "first", evidence: [{ docId: "a", statementId: null, role: "side" as const, quote: "A" }, { docId: "b", statementId: null, role: "side" as const, quote: "B" }] };
    const id = await recordFlag(mem.store, VAULT, plan, "now");
    expect(await recordFlag(mem.store, VAULT, plan, "now")).toBe(id);
    expect(mem.state.evidence).toHaveLength(2);
  });
});

describe("every vault", () => {
  it("is scanned in turn, the one scanned longest ago first, and one that fails does not stop the rest", async () => {
    mem.state.vaults = ["v0", VAULT, "v2"];
    write("a", "A", "Seats are 5.", [statement("Seat limit", "5")]);
    const real = mem.store.changedDocs;
    mem.store.changedDocs = async (vaultId, after, limit) => {
      if (vaultId === "v0") throw new Error("the database is away");
      if (vaultId === "v2") throw "a string was thrown";
      return real(vaultId, after, limit);
    };
    clock += 60_000;
    const report = await scanVaults(deps(), { ...limits, deadline: clock + 600_000 });
    expect(report.vaults.map((v) => v.vaultId)).toEqual([VAULT]);
    expect(report.errors).toEqual([{ vaultId: "v0", error: "the database is away" }, { vaultId: "v2", error: "a string was thrown" }]);
    expect(report.left).toBe(0);
    expect(mem.state.cursors.get("v0/vault")).toMatchObject({ locked_until: null, last_error: "the database is away" });
  });

  it("stops at the first vault the model is down for, and counts the rest as not reached", async () => {
    mem.state.vaults = ["v0", VAULT, "v2", "v3"];
    write("a", "A", "Seats are 5.", [statement("Seat limit", "5")]);
    down = "unreachable";
    clock += 60_000;
    const report = await scanVaults(deps(), { ...limits, deadline: clock + 600_000 });
    // v0 has nothing to read, so nothing is asked and it passes.
    expect(report.vaults.map((v) => v.vaultId)).toEqual(["v0", VAULT]);
    expect(report).toMatchObject({ modelDown: "unreachable", left: 2, errors: [] });
  });

  it("says how many it did not reach", async () => {
    mem.state.vaults = ["v0", VAULT];
    const report = await scanVaults(deps(), { ...limits, deadline: clock });
    expect(report).toEqual({ vaults: [], errors: [], left: 2 });
  });
});
