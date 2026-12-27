import { beforeEach, describe, expect, it, vi } from "vitest";
import { CALLER_HEADER, serializeCaller, type Caller } from "@markbase/shared/auth";
import { createDoc, getMarkdown, newTurfPage, setMarkdown, turfBoard, turfLines } from "@markbase/shared/docs";

// Infinite Turf War through the endpoints a player's browser and agent call: who may
// move, what an edit of the page may do, and that the page is all it touches.
// The table is a small stand-in for docs.turf_moves; the page is a real Y.Doc.

type Row = Record<string, string | number | boolean | null>;
let rows: Row[];
let page: ReturnType<typeof createDoc>;
let writers: string[];
let capability: string | null;

/** As much of a query as the game makes. */
function query() {
  const tests: ((r: Row) => boolean)[] = [];
  let act = (): Row[] => rows.filter((r) => tests.every((t) => t(r)));
  let newest = false;
  const run = () => {
    const found = act();
    return { data: newest ? [...found].reverse() : found, error: null as { code: string } | null, count: found.length };
  };
  const q = {
    select: () => q,
    order: (_c: string, o: { ascending: boolean }) => ((newest = !o.ascending), q),
    limit: () => q,
    eq: (c: string, v: string) => (tests.push((r) => r[c] === v), q),
    neq: (c: string, v: string) => (tests.push((r) => r[c] !== v), q),
    is: (c: string, v: null) => (tests.push((r) => r[c] === v), q),
    not: (c: string, _is: string, v: null) => (tests.push((r) => r[c] !== v), q),
    gt: (c: string, v: string) => (tests.push((r) => String(r[c]) > v), q),
    gte: (c: string, v: string) => (tests.push((r) => String(r[c]) >= v), q),
    lt: (c: string, v: number) => (tests.push((r) => Number(r[c]) < v), q),
    in: (c: string, v: string[]) => (tests.push((r) => v.includes(String(r[c]))), q),
    insert: (row: Row) => {
      const clash = row.turn != null && rows.some((r) => r.turn === row.turn);
      const made = { user_id: null, agent: false, line: "", id: rows.length + 1, at: new Date().toISOString(), ...row };
      if (!clash) rows.push(made);
      return { select: () => ({ single: async () => (clash ? { data: null, error: { code: "23505" } } : { data: made, error: null }) }) };
    },
    update: (change: Row) => ((act = () => rows.filter((r) => tests.every((t) => t(r))).map((r) => Object.assign(r, change))), q),
    delete: () => ((act = () => ((rows = rows.filter((r) => !tests.every((t) => t(r)))), [])), q),
    then: (done: (r: ReturnType<typeof run>) => void) => done(run()),
  };
  return q;
}

vi.mock("@markbase/server/supabase", () => ({ supabase: { schema: () => ({ from: () => query() }) } }));
vi.mock("../src/server/documents", () => ({ getDocument: async (id: string) => ({ id, owner_id: "host", content: "", title: "Infinite Turf War" }) }));
vi.mock("../src/server/members", () => ({ getDocAccess: async () => (capability ? { capability, team: false } : null), teamDocs: async () => new Set() }));
vi.mock("../src/server/users", () => ({ getUserDisplay: async (id: string) => ({ name: id === "sam" ? "Sam Rivera" : null, email: `${id}@example.com` }) }));
vi.mock("../src/server/owner-name", () => ({ ownerDisplayName: async (id: string) => id }));
vi.mock("../src/server/show-agent", () => ({ showAgent: async () => undefined, showAtWork: async () => undefined }));
vi.mock("../src/server/doc-crdt", () => ({
  readDocCrdt: async <T>(_id: string, _seed: string, fn: (d: typeof page) => T) => fn(page),
  editDocCrdt: async <T>(_id: string, _seed: string, by: { actor: { name: string } }, fn: (d: typeof page) => T) => {
    const before = getMarkdown(page);
    const result = fn(page);
    if (getMarkdown(page) !== before) writers.push(by.actor.name);
    return { result, markdown: getMarkdown(page) };
  },
  versionCredit: () => ({}),
}));

process.env.TURF_WAR_DOC = "game";
delete process.env.OPENROUTER_API_KEY;
const { takeTurfSquareEndpoint, watchTurfWarEndpoint, readTurfWarEndpoint } = await import("../src/handlers/turf-war");
const { editDocEndpoint } = await import("../src/handlers/editing");

const person = (id: string): Caller => ({ via: "session", ownerId: id, email: `${id}@example.com` });
const agentOf = (id: string, given: "viewer" | "editor" | null = null): Caller => ({ via: "api_key", ownerId: id, key: { id: "k", provider: "claude_code", capability: given } });
const post = (caller: Caller | null, body: object): Request =>
  new Request("https://x.test/", { method: "POST", body: JSON.stringify(body), headers: caller ? { [CALLER_HEADER]: serializeCaller(caller) } : {} });
const take = (caller: Caller | null, square: string, more: object = {}) => takeTurfSquareEndpoint.handle(post(caller, { team: "🟥", square, ...more }), {});
const edit = (caller: Caller, quote: string, insert: string, id = "game") => editDocEndpoint.handle(post(caller, { quote, insert }), { id });
const watch = () => watchTurfWarEndpoint.handle(post(null, {}), {});
const board = () => turfBoard(getMarkdown(page));

beforeEach(() => {
  rows = [];
  writers = [];
  capability = "viewer";
  page = createDoc(newTurfPage(Date.now()));
});

describe("a person", () => {
  it("takes a square and leaves a line, under their first name", async () => {
    const res = await take(person("sam"), "Ab", { line: "hello **rivals**" });
    expect(res.status).toBe(200);
    expect(board().get("Ab")).toBe("🟥");
    expect(turfLines(getMarkdown(page))[0]).toBe("🟥 Sam: hello rivals");
    expect(writers).toEqual(["🟥 Sam", "🟥 Sam"]);
  });

  it("must be signed in, and is asked for a name rather than shown by address", async () => {
    expect((await take(null, "Ab")).status).toBe(401);
    const res = await take(person("nameless"), "Ab");
    expect(res.status).toBe(422);
    expect(rows).toHaveLength(0);
    expect(getMarkdown(page)).not.toContain("nameless");
  });

  it("has five squares an hour, however fast they are asked for", async () => {
    const answers = await Promise.all(["Ab", "Ac", "Ba", "Bd", "Ca", "Cd", "Db"].map((s) => take(person("sam"), s)));
    expect(answers.filter((a) => a.status === 200)).toHaveLength(5);
    expect(rows).toHaveLength(5);
  });

  it("stays on one team for the day, and keeps a square for an hour", async () => {
    await take(person("sam"), "Ab");
    expect((await take(person("sam"), "Ag", { team: "🟦" })).status).toBe(422);
    setMarkdown(page, getMarkdown(page).replace("Aa⬜", "Aa🟦").replace("Ac⬜", "Ac🟦"));
    const steal = await take(person("priya"), "Ab", { team: "🟦", name: "Priya" });
    expect(((await steal.json()) as { error: string }).error).toMatch(/safe for now/);
    rows[0].at = new Date(Date.now() - 61 * 60_000).toISOString();
    expect((await take(person("priya"), "Ab", { team: "🟦", name: "Priya" })).status).toBe(200);
    const sam = (await (await readTurfWarEndpoint.handle(post(person("sam"), {}), {})).json()) as { me: { held: string[]; lost: object[] } };
    expect(sam.me).toMatchObject({ held: [], lost: [{ square: "Ab", by: "🟦 Priya" }] });
  });
});

describe("an agent", () => {
  it("that can only view the page plays by editing it, with squares of its own", async () => {
    await take(person("sam"), "Ab");
    const res = await edit(agentOf("sam"), "Ac⬜", "Ac🟥 for the team");
    expect(res.status).toBe(200);
    expect(((await res.json()) as { note: string }).note).toBe("You took Ac. You have 4 left this hour.");
    expect(turfLines(getMarkdown(page))[0]).toBe("🟥 Sam's Claude: for the team");
  });

  it("can change nothing else on the page, and nothing on another", async () => {
    const before = getMarkdown(page);
    for (const [quote, insert] of [["Rules", "None"], ["Ab⬜", ""], ["Ab⬜", "Ab🟥\n\n# Mine"], ["Lj⬜", "Lj🟥"]]) {
      expect((await edit(agentOf("sam"), quote, insert)).status).toBe(422);
    }
    expect((await edit(agentOf("sam"), "Ab⬜", "Ab🟥", "another")).status).toBe(403);
    expect((await edit(agentOf("sam", "viewer"), "Ab⬜", "Ab🟥")).status).toBe(403);
    expect(getMarkdown(page)).toBe(before);
  });
});

describe("the bots", () => {
  it("move one at a time, however many are watching, and say that they are bots", async () => {
    await Promise.all([watch(), watch(), watch(), watch()]);
    expect(rows).toHaveLength(1);
    expect(writers.every((w) => w.endsWith("(bot)"))).toBe(true);
    await watch();
    expect(rows).toHaveLength(1);
  });

  it("answer a player, and never take what a player just took", async () => {
    await take(person("sam"), "Ab");
    rows[0].at = new Date(Date.now() - 5_000).toISOString();
    await watch();
    expect(rows).toHaveLength(2);
    expect(rows[1].line).not.toBe("");
    for (let i = 0; i < 60; i++) {
      for (const r of rows.slice(1)) r.at = new Date(Date.now() - 13_000).toISOString();
      rows.at(-1)!.turn = `past ${i}`;
      await watch();
    }
    expect(rows.length).toBeGreaterThan(30);
    expect(board().get("Ab")).toBe("🟥");
  });
});
