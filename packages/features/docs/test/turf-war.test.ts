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
vi.mock("../src/server/documents", () => ({ getDocument: async (id: string) => ({ id, owner_id: "host", vault_id: "vault", content: "", title: "Infinite Turf War" }) }));
vi.mock("../src/server/vaults", async (real) => ({ ...(await real<object>()), getVault: async (id: string) => ({ id, owner_id: "host", name: "v", kind: "personal" }), deleteVault: async () => undefined }));
vi.mock("../src/server/members", () => ({ getDocAccess: async () => (capability ? { capability, team: false } : null), teamDocs: async () => new Set() }));
vi.mock("../src/server/users", () => ({ getUserDisplay: async (id: string) => ({ name: id === "sam" ? "Sam Rivera" : null, email: `${id}@example.com` }) }));
vi.mock("../src/server/owner-name", () => ({ ownerDisplayName: async (id: string) => id }));
vi.mock("../src/server/show-agent", () => ({ showAgent: async () => undefined, showAtWork: async () => undefined }));
vi.mock("../src/server/doc-crdt", async (real) => ({
  ...(await real<object>()),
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
const {
  editDocEndpoint, writeCrdtEndpoint, restoreDocEndpoint, renameDocEndpoint, deleteDocEndpoint, acceptRevisionsEndpoint, rejectRevisionsEndpoint, trackingEndpoint,
  setPropertyEndpoint, addCommentEndpoint, resolveCommentEndpoint, publishEndpoint, unpublishEndpoint, createLinkEndpoint, addTabEndpoint, deleteVaultEndpoint,
} = await import("../src/handlers");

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

describe("the board", () => {
  const owner = "host";
  // Every endpoint that writes to a document, and what a cheat would send it.
  const cheats: [string, { handle: (req: Request, params: Record<string, string>) => Promise<Response> }, object, Record<string, string>?][] = [
    ["an edit", editDocEndpoint, { quote: "Ab⬜", insert: "Ab🟥\n| Ac🟥 |" }],
    ["a square in rival land", editDocEndpoint, { quote: "Lj⬜", insert: "Lj🟥" }],
    ["the score", editDocEndpoint, { quote: "The board is open.", insert: "Red won." }],
    ["live sync", writeCrdtEndpoint, { state: "AAA=" }],
    ["an old version", restoreDocEndpoint, { version: 0 }],
    ["a new title", renameDocEndpoint, { title: "Mine", syncHeading: true }],
    ["deleting it", deleteDocEndpoint, {}],
    ["accepting changes", acceptRevisionsEndpoint, { all: true }],
    ["rejecting changes", rejectRevisionsEndpoint, { all: true }],
    ["tracking", trackingEndpoint, { on: true }],
    ["a property", setPropertyEndpoint, { key: "status", value: "won" }],
    ["a comment", addCommentEndpoint, { body: "hi" }],
    ["resolving a comment", resolveCommentEndpoint, { resolved: true }, { cid: "c" }],
    ["publishing", publishEndpoint, {}],
    ["unpublishing", unpublishEndpoint, {}],
    ["a share link", createLinkEndpoint, { mode: "member", capability: "editor" }],
    ["a tab", addTabEndpoint, { title: "x" }],
  ];

  for (const [what, endpoint, body, params] of cheats) {
    it(`is not changed by an agent through ${what}, whoever's it is`, async () => {
      const before = getMarkdown(page);
      for (const [who, shared] of [[agentOf(owner), null], [agentOf(owner, "editor"), null], [agentOf("sam"), "viewer"], [agentOf("sam"), "editor"], [agentOf("sam"), "owner"]] as const) {
        capability = shared;
        const res = await endpoint.handle(post(who, body), { id: "game", ...params });
        expect([403, 422], `${who.ownerId} as ${shared}: ${res.status}`).toContain(res.status);
      }
      expect(getMarkdown(page)).toBe(before);
    });
  }

  it("is not changed by a person it was shared with, nor by a view that finds it", async () => {
    capability = "editor";
    expect((await writeCrdtEndpoint.handle(post(person("sam"), { state: "AAA=" }), { id: "game" })).status).toBe(403);
    expect((await edit(person("sam"), "The board is open.", "Red won.")).status).toBe(422);
  });

  it("can be put right by its owner, signed in", async () => {
    expect((await edit(person(owner), "The board is open.", "Welcome.")).status).toBe(200);
    expect(getMarkdown(page)).toContain("Welcome.");
  });

  it("goes with its vault only when its owner says so, signed in", async () => {
    expect((await deleteVaultEndpoint.handle(post(agentOf(owner), {}), { id: "vault" })).status).toBe(403);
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
