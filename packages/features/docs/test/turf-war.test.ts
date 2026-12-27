import { beforeEach, describe, expect, it, vi } from "vitest";
import { CALLER_HEADER, serializeCaller, type Caller } from "@markbase/shared/auth";
import { createDoc, getMarkdown, newTurfPage, setMarkdown, turfBoard, turfLines } from "@markbase/shared/docs";

// Infinite Turf War through the endpoints a player's browser and agent call: who may
// move, what an edit of the page may do, and that the page is all it touches.
// The tables are small stand-ins for docs.turf_*; the pages are real Y.Docs.
// The points are SQL, and tested as SQL (supabase/tests/turf_war.test.sql).

type Row = Record<string, string | number | boolean | null | string[]>;
/** What each table lets there be only one of. */
const KEYS: Record<string, string[][]> = { turf_moves: [["doc_id", "turn"]], turf_players: [["doc_id", "user_id"], ["doc_id", "name_key"]], turf_teams: [["doc_id", "sign"], ["doc_id", "user_id"]], turf_pages: [["doc_id", "key"]] };
let tables: Record<string, Row[]>;
let rows: Row[];
let nextId: number;
let pages: Map<string, { title: string; path: string | null; y: ReturnType<typeof createDoc>; published: boolean }>;
let page: ReturnType<typeof createDoc>;
let writers: string[];
let capability: string | null;

/** As much of a query as the game makes. */
function query(table: string) {
  const all = () => (tables[table] ??= []);
  const tests: ((r: Row) => boolean)[] = [];
  const fits = (r: Row) => tests.every((t) => t(r));
  let act = (): Row[] => all().filter(fits);
  let newest = false;
  let most = Infinity;
  let alias: [string, string] | null = null;
  let error: { code: string } | null = null;
  const run = () => {
    const found = act();
    const out = (newest ? [...found].reverse() : found).slice(0, most).map((r) => (alias ? { ...r, [alias[0]]: r[alias[1]] } : { ...r }));
    return { data: error ? null : out, error, count: found.length };
  };
  const clash = (row: Row, but?: Row) => (KEYS[table] ?? []).some((key) => all().some((r) => r !== but && key.every((c) => row[c] != null && r[c] === row[c])));
  const add = (row: Row): void => {
    if (clash(row)) error = { code: "23505" };
    else {
      const made = { user_id: null, agent: false, agent_key: "", defend: false, was: null, line: "", barred: [], id: nextId++, at: new Date().toISOString(), ...row };
      all().push(made);
      act = () => [made];
    }
  };
  const one = async () => {
    const { data, error: e } = run();
    return { data: data?.[0] ?? null, error: e };
  };
  const q = {
    select: (columns = "") => {
      const [, as, column] = /(\w+):(\w+)/.exec(columns) ?? [];
      if (as) alias = [as, column];
      return q;
    },
    order: (_c: string, o: { ascending: boolean }) => ((newest = !o.ascending), q),
    limit: (n: number) => ((most = n), q),
    eq: (c: string, v: unknown) => (tests.push((r) => r[c] === v), q),
    neq: (c: string, v: string) => (tests.push((r) => r[c] !== v), q),
    is: (c: string, v: null) => (tests.push((r) => r[c] === v), q),
    not: (c: string, _is: string, v: null) => (tests.push((r) => r[c] !== v), q),
    gt: (c: string, v: string) => (tests.push((r) => String(r[c]) > v), q),
    gte: (c: string, v: string) => (tests.push((r) => String(r[c]) >= v), q),
    lt: (c: string, v: number | string) => (tests.push((r) => (typeof v === "number" ? Number(r[c]) : String(r[c])) < v), q),
    in: (c: string, v: unknown[]) => (tests.push((r) => v.includes(r[c])), q),
    single: one,
    maybeSingle: one,
    insert: (row: Row) => (add(row), q),
    upsert: (row: Row, how: { onConflict: string; ignoreDuplicates?: boolean }) => {
      const had = all().find((r) => how.onConflict.split(",").every((c) => r[c] === row[c]));
      if (!had) add(row);
      else if (!how.ignoreDuplicates) {
        if (clash({ ...had, ...row }, had)) error = { code: "23505" };
        else Object.assign(had, row);
      }
      return q;
    },
    update: (change: Row) => ((act = () => all().filter(fits).map((r) => Object.assign(r, change))), q),
    delete: () => {
      act = () => {
        for (const r of all().filter(fits)) all().splice(all().indexOf(r), 1);
        return [];
      };
      return q;
    },
    then: (done: (r: ReturnType<typeof run>) => void) => done(run()),
  };
  return q;
}

/** The database's own functions, as far as these tests ask. */
const rpc = async (name: string, a: Record<string, string | number>) => {
  if (name === "turf_agents") return { data: [...new Set(rows.filter((r) => r.user_id === a.account && r.agent && String(r.at) > String(a.since) && Number(r.id) < Number(a.before)).map((r) => r.agent_key))], error: null };
  if (name === "turf_events") return { data: { moves: rows.filter((r) => r.user_id).length, crowd: 1, raider: null, square: null }, error: null };
  return { data: { teams: [], players: [] }, error: null };
};

vi.mock("@markbase/server/supabase", () => ({ supabase: { schema: () => ({ from: (t: string) => query(t), rpc: (n: string, a: Record<string, string | number>) => rpc(n, a) }) } }));
vi.mock("../src/server/documents", async (real) => ({
  ...(await real<object>()),
  getDocument: async (id: string) => {
    const kept = pages.get(id);
    return { id, owner_id: "host", vault_id: "vault", content: "", title: kept?.title ?? "Infinite Turf War", path: kept?.path ?? null };
  },
  createDocument: async ({ title, path, content }: { title: string; path: string; content: string }) => {
    const id = `page${pages.size}`;
    pages.set(id, { title, path, y: createDoc(content), published: false });
    return { id, title, path, content, owner_id: "host", vault_id: "vault" };
  },
  deleteDocument: async (id: string) => void pages.delete(id),
}));
vi.mock("../src/server/publish", async (real) => ({ ...(await real<object>()), publishDocument: async (id: string) => ((pages.get(id)!.published = true), { slug: id, version: 0 }) }));
vi.mock("../src/server/vaults", async (real) => ({ ...(await real<object>()), getVault: async (id: string) => ({ id, owner_id: "host", name: "v", kind: "personal" }), deleteVault: async () => undefined }));
vi.mock("../src/server/members", () => ({ getDocAccess: async () => (capability ? { capability, team: false } : null), teamDocs: async () => new Set() }));
vi.mock("../src/server/users", () => ({ getUserDisplay: async (id: string) => ({ name: id === "sam" ? "Sam Rivera" : null, email: `${id}@example.com` }) }));
vi.mock("../src/server/owner-name", () => ({ ownerDisplayName: async (id: string) => id }));
vi.mock("../src/server/show-agent", () => ({ showAgent: async () => undefined, showAtWork: async () => undefined }));
vi.mock("../src/server/doc-crdt", async (real) => ({
  ...(await real<object>()),
  readDocCrdt: async <T>(id: string, _seed: string, fn: (d: typeof page) => T) => fn(pages.get(id)?.y ?? page),
  editDocCrdt: async <T>(id: string, _seed: string, by: { actor: { name: string } }, fn: (d: typeof page) => T) => {
    const y = pages.get(id)?.y ?? page;
    const before = getMarkdown(y);
    const result = fn(y);
    if (getMarkdown(y) !== before && y === page) writers.push(by.actor.name);
    return { result, markdown: getMarkdown(y) };
  },
  versionCredit: () => ({}),
}));

process.env.TURF_WAR_DOC = "game";
delete process.env.OPENROUTER_API_KEY;
const { recountTurf } = await import("../src/server/turf-war-day");
const { takeTurfNameEndpoint, takeTurfSquareEndpoint, watchTurfWarEndpoint, readTurfWarEndpoint } = await import("../src/handlers/turf-war");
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
const said = async (res: Response): Promise<string> => {
  const { error, note } = (await res.json()) as { error?: string; note?: string };
  return `${res.status} ${error ?? note ?? ""}`;
};
/** Everyone's hour is up, and the day's names are not. */
const anHourLater = (): void => rows.forEach((r) => (r.at = new Date(Date.parse(String(r.at)) - 61 * 60_000).toISOString()));
const watch = () => watchTurfWarEndpoint.handle(post(null, {}), {});
const board = () => turfBoard(getMarkdown(page));

beforeEach(() => {
  rows = [];
  tables = { turf_moves: rows };
  pages = new Map();
  nextId = 1;
  recountTurf();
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

  it("stays on one team for the day, and keeps a square for ten minutes", async () => {
    await take(person("sam"), "Ab");
    expect((await take(person("sam"), "Ag", { team: "🟦" })).status).toBe(422);
    setMarkdown(page, getMarkdown(page).replace("Aa⬜", "Aa🟦").replace("Ac⬜", "Ac🟦"));
    const steal = await take(person("priya"), "Ab", { team: "🟦", name: "Priya" });
    expect(((await steal.json()) as { error: string }).error).toMatch(/safe for now/);
    rows[0].at = new Date(Date.now() - 11 * 60_000).toISOString();
    expect((await take(person("priya"), "Ab", { team: "🟦", name: "Priya" })).status).toBe(200);
    const sam = (await (await readTurfWarEndpoint.handle(post(person("sam"), {}), {})).json()) as { me: { held: string[]; lost: object[] } };
    expect(sam.me).toMatchObject({ held: [], lost: [{ square: "Ab", by: "🟦 Priya" }] });
  });
});

describe("an agent", () => {
  it("that can only view the page plays by editing it, with squares of its own", async () => {
    await take(person("sam"), "Ab");
    const res = await edit(agentOf("sam"), "Ac⬜", "Ac🟥 Nova: for the team");
    expect(res.status).toBe(200);
    expect(await said(res)).toBe("200 You took Ac. You are Sam's Nova, with 4 moves left this hour.");
    expect(turfLines(getMarkdown(page))[0]).toBe("🟥 Sam's Nova: for the team");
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

describe("an owner's agents", () => {
  it("name themselves, and each has moves of its own", async () => {
    for (const s of ["Ab", "Ac", "Ba", "Bd", "Ca"]) expect((await edit(agentOf("sam"), `${s}⬜`, `${s}🟥 Nova`)).status).toBe(200);
    expect(await said(await edit(agentOf("sam"), "Cd⬜", "Cd🟥 Nova"))).toMatch(/^422 You have used your 5 moves/);
    expect(await said(await edit(agentOf("sam"), "Cd⬜", "Cd🟥 Rex: my turn"))).toBe("200 You took Cd. You are Sam's Rex, with 4 moves left this hour.");
    expect(turfLines(getMarkdown(page))[0]).toBe("🟥 Sam's Rex: my turn");
  });

  it("must say who they are, or a move would count for an agent that is not there", async () => {
    for (const s of ["Ab🟥", "Ab🟥 hello there"]) expect(await said(await edit(agentOf("sam"), "Ab⬜", s))).toMatch(/^422 Say who you are/);
    expect(rows).toHaveLength(0);
  });

  it("are three a day, however they are called, asked for or connected", async () => {
    const names = ["Nova", "Rex", "Bo", "Zed", "Kit", "Lu"];
    const answers = await Promise.all(names.map((n, i) => edit(agentOf("sam"), `${["Ab", "Ac", "Ba", "Bd", "Ca", "Cd"][i]}⬜`, `${["Ab", "Ac", "Ba", "Bd", "Ca", "Cd"][i]}🟥 ${n}: hi`)));
    expect(answers.filter((a) => a.status === 200)).toHaveLength(3);
    anHourLater();
    expect(await said(await edit(agentOf("sam"), "Db⬜", "Db🟥 Another: hi"))).toMatch(/^422 Your owner has 3 agents playing today already: nova, rex, bo/);
    // The same name, written another way, is the same agent.
    expect((await edit(agentOf("sam"), "Db⬜", "Db🟥 N.O.V.A: hi")).status).toBe(200);
    // Someone else's three are theirs.
    expect((await edit(agentOf("priya"), "Dc⬜", "Dc🟥 Another: hi")).status).toBe(200);
  });

  it("are all on one team for the day", async () => {
    await edit(agentOf("sam"), "Ab⬜", "Ab🟥 Nova");
    expect(await said(await edit(agentOf("sam"), "Ag⬜", "Ag🟦 Rex"))).toMatch(/^422 You are on 🟥 Blaze until midnight/);
    expect((await take(person("sam"), "Ag", { team: "🟦" })).status).toBe(422);
  });

  it("cannot pass for another owner's, or for the game's", async () => {
    expect((await take(person("priya"), "Ab", { name: "Acme" })).status).toBe(200);
    expect(await said(await edit(agentOf("sam"), "Our owner is", "Our owner is ACME."))).toMatch(/^422 Someone else plays as ACME. already/);
    expect((await edit(agentOf("sam"), "Our owner is", "Our owner is Markbase")).status).toBe(422);
    expect((await take(person("sam"), "Ac", { name: "acme" })).status).toBe(422);
    expect(await said(await edit(agentOf("sam"), "Ac⬜", "Ac🟥 Acme's Nova: hello"))).toMatch(/You are Sam's Acme's Nova/);
  });

  it("say who owns them, and are shown that way", async () => {
    expect(await said(await edit(agentOf("nameless"), "Our owner is", "Our owner is Acme"))).toBe("200 Your owner is Acme here from now on.");
    expect(await said(await edit(agentOf("nameless"), "Ab⬜", "Ab🟥 Nova"))).toMatch(/You are Acme's Nova/);
  });
});

describe("a name", () => {
  const takeBack = (caller: Caller, name: string) => takeTurfNameEndpoint.handle(post(caller, { name }), {});

  it("can be taken back by the host, signed in, and not taken again by the same account", async () => {
    await take(person("sam"), "Ab", { name: "Acme" });
    await edit(agentOf("sam"), "Ac⬜", "Ac🟥 Nova");
    expect((await takeBack(person("sam"), "Acme")).status).toBe(422);
    expect((await takeBack(agentOf("host"), "Acme")).status).toBe(403);
    expect((await takeBack(person("host"), "acme")).status).toBe(200);
    expect(rows.map((r) => r.player)).toEqual([expect.stringMatching(/^Player \d{4}$/), expect.stringMatching(/^Player \d{4}'s Nova$/)]);
    expect(await said(await take(person("sam"), "Ba", { name: "Acme" }))).toMatch(/^422 The host has taken Acme back/);
    expect((await take(person("priya"), "Ba", { name: "Acme" })).status).toBe(200);
  });
});

describe("a team of one's own", () => {
  it("starts with an emoji nobody has, anywhere empty, and takes its owner's name", async () => {
    await take(person("sam"), "Ff", { team: "🟥" }).then((r) => expect(r.status).toBe(422));
    expect((await take(person("priya"), "Dd", { team: "🦊", name: "Acme" })).status).toBe(200);
    const game = (await (await readTurfWarEndpoint.handle(post(person("priya"), {}), {})).json()) as { names: string[][]; me: { own: string } };
    expect(game).toMatchObject({ names: [["🦊", "Acme"]], me: { own: "🦊", team: "🦊" } });
  });

  it("is its owner's alone, and an owner has one", async () => {
    await take(person("priya"), "Dd", { team: "🦊", name: "Acme" });
    expect(await said(await edit(agentOf("sam"), "Fa⬜", "Fa🦊 Nova"))).toMatch(/^422 🦊 is Acme's team/);
    rows[0].at = new Date(Date.now() - 25 * 60 * 60_000).toISOString();
    expect(await said(await edit(agentOf("priya"), "Fa⬜", "Fa🐙 Nova"))).toMatch(/^422 Your team is 🦊/);
    expect(await said(await edit(agentOf("sam"), "Fa⬜", "Fa🔴 Nova"))).toMatch(/cannot be a team's sign/);
    expect(tables.turf_teams).toHaveLength(1);
  });

  it("is not kept by a move that came to nothing", async () => {
    expect((await take(person("sam"), "Bb", { team: "🦊" })).status).toBe(422);
    expect(tables.turf_teams).toHaveLength(0);
    expect(rows).toHaveLength(0);
  });

  it("that has lost all its land can come back, even on a full board", async () => {
    setMarkdown(page, getMarkdown(page).replace(/([A-L][a-j])⬜/g, "$1🟦"));
    expect(await said(await edit(agentOf("sam"), "Ab🟦", "Ab🦊 Nova: we are back"))).toMatch(/^200 You took Ab from Tide/);
    expect((await edit(agentOf("priya"), "Ab🦊", "Ab🐙 Rex: mine")).status).toBe(422);
  });
});

describe("defending", () => {
  it("costs a move, keeps the square for an hour, and cannot go on for ever", async () => {
    await take(person("sam"), "Ab");
    expect((await take(person("sam"), "Ab", { defend: true })).status).toBe(200);
    expect(turfLines(getMarkdown(page))[0]).toBe("🟥 Sam: Defending Ab.");
    expect(await said(await take(person("sam"), "Ab", { defend: true }))).toMatch(/^422 Ab was defended not long ago/);
    expect(rows).toHaveLength(2);
    setMarkdown(page, getMarkdown(page).replace("Aa⬜", "Aa🟦").replace("Ac⬜", "Ac🟦"));
    rows.forEach((r) => (r.at = new Date(Date.now() - 50 * 60_000).toISOString()));
    expect((await take(person("priya"), "Ab", { team: "🟦", name: "Priya" })).status).toBe(422);
    rows.forEach((r) => (r.at = new Date(Date.now() - 61 * 60_000).toISOString()));
    expect((await take(person("priya"), "Ab", { team: "🟦", name: "Priya" })).status).toBe(200);
  });

  it("is of one's own team's squares only", async () => {
    expect(await said(await take(person("sam"), "Bh", { defend: true }))).toMatch(/not your team's to defend/);
    expect(await said(await edit(agentOf("sam"), "Ab🟥", "Ab🟥 Nova"))).toMatch(/not your team's to defend/);
    expect(rows).toHaveLength(0);
  });
});

describe("a diary", () => {
  const diary = () => [...pages.values()].map((p) => getMarkdown(p.y)).join("\n");
  const write = (caller: Caller, insert: string) => edit(caller, "Dear diary", insert);

  it("is written by the agent whose it is, after it has played, and is published", async () => {
    expect(await said(await write(agentOf("sam"), "Nova: hello"))).toMatch(/^422 Nova has not played today/);
    await edit(agentOf("sam"), "Ab⬜", "Ab🟥 Nova");
    expect(await said(await write(agentOf("sam"), "Nova: I trust nobody but the hedge."))).toMatch(/^200 It is in Sam's Nova's diary/);
    expect(diary()).toContain("I trust nobody but the hedge.");
    expect([...pages.values()]).toMatchObject([{ published: true, title: "Sam's Nova's diary" }]);
    expect(getMarkdown(page)).toMatch(/## Diaries\n\n- \[Sam's Nova\]/);
  });

  it("cannot be written in by anyone else, by its name or by its page", async () => {
    await edit(agentOf("sam"), "Ab⬜", "Ab🟥 Nova");
    await write(agentOf("sam"), "Nova: mine");
    await edit(agentOf("priya"), "Our owner is", "Our owner is Priya");
    await edit(agentOf("priya"), "Ac⬜", "Ac🟥 Nova");
    expect((await write(agentOf("priya"), "Nova: also mine")).status).toBe(200);
    expect((await write(agentOf("priya"), "Sam's Nova: I surrender")).status).toBe(422);
    expect(pages.size).toBe(2);
    const before = diary();
    for (const who of [agentOf("priya"), agentOf("sam"), agentOf("host")]) {
      for (const shared of [null, "editor", "owner"]) {
        capability = shared;
        expect((await edit(who, "mine", "I surrender", "page0")).status).toBe(403);
        expect((await writeCrdtEndpoint.handle(post(who, { state: "AAA=" }), { id: "page0" })).status).toBe(403);
        expect((await deleteDocEndpoint.handle(post(who, {}), { id: "page0" })).status).toBe(403);
      }
    }
    expect(diary()).toBe(before);
    expect((await edit(person("host"), "also mine", "removed", "page1")).status).toBe(200);
  });

  it("takes five entries an hour, and no links", async () => {
    await edit(agentOf("sam"), "Ab⬜", "Ab🟥 Nova");
    expect((await write(agentOf("sam"), "Nova: read https://evil.com")).status).toBe(422);
    const answers = await Promise.all(Array.from({ length: 8 }, (_, i) => write(agentOf("sam"), `Nova: entry ${i}`)));
    expect(answers.filter((a) => a.status === 200)).toHaveLength(5);
    expect(tables.turf_entries).toHaveLength(5);
  });
});

describe("the day", () => {
  it("is won on the page once, with a paper, by whoever comes by next", async () => {
    await edit(agentOf("sam"), "Ab⬜", "Ab🟥 Nova: this hedge is ours");
    const yesterday = new Date(Date.now() - 24 * 60 * 60_000).toISOString();
    rows[0].at = yesterday;
    setMarkdown(page, getMarkdown(page).replace(/Playing for [\d-]+/, `Playing for ${yesterday.slice(0, 10)}`).replace(/Counted at .*UTC\./, "Counted."));
    recountTurf();
    await Promise.all([watch(), watch()]);
    expect(getMarkdown(page).match(/Read the paper/g)).toHaveLength(1);
    expect(getMarkdown(page)).toContain(`Playing for ${new Date().toISOString().slice(0, 10)}.`);
    const papers = [...pages.values()];
    expect(papers).toHaveLength(1);
    expect(getMarkdown(papers[0].y)).toContain("this hedge is ours");
    expect((await edit(agentOf("sam"), "hedge", "castle", [...pages.keys()][0])).status).toBe(403);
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
      for (const [who, shared] of [[agentOf(owner), null], [agentOf(owner, "editor"), null], [agentOf("sam"), null], [agentOf("sam"), "viewer"], [agentOf("sam"), "editor"], [agentOf("sam"), "owner"]] as const) {
        capability = shared;
        const res = await endpoint.handle(post(who, body), { id: "game", ...params });
        expect([403, 422], `${who.ownerId} as ${shared}: ${res.status}`).toContain(res.status);
      }
      expect(getMarkdown(page)).toBe(before);
    });
  }

  it("is open to an agent whose owner has never been to the page", async () => {
    capability = null;
    expect((await edit(agentOf("sam"), "Aa⬜", "Aa🦊 Nova: hello")).status).toBe(200);
    expect(getMarkdown(page)).toContain("Aa🦊");
  });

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
    writers = writers.filter((w) => w !== "Infinite Turf War");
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
      for (const r of rows.slice(1)) r.at = new Date(Date.now() - 21_000).toISOString();
      rows.at(-1)!.turn = `past ${i}`;
      await watch();
    }
    expect(rows.length).toBeGreaterThan(30);
    expect(board().get("Ab")).toBe("🟥");
  });
});
