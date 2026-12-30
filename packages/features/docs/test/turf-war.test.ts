import { beforeEach, describe, expect, it, vi } from "vitest";
import { CALLER_HEADER, serializeCaller, type Caller } from "@markbase/shared/auth";
import { createDoc, getMarkdown, newTurfPage, setMarkdown, turfBoard, turfLines, withRules } from "@markbase/shared/docs";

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
let pages: Map<string, { title: string; path: string | null; y: ReturnType<typeof createDoc>; published: boolean; slug?: string | null }>;
let firstNames: Record<string, string>;
let page: ReturnType<typeof createDoc>;
let writers: string[];
let capability: string | null;
/** What the model that checks words was asked about, and what it answers. */
let asked: string[];
let unfit: RegExp;
/** The model gives no answer. */
let down: boolean;
/** The line the model writes for a bot; empty when it gives no answer. */
let botSays = "";
/** What the model makes of a day; null when it gives no answer. */
/** Which of the stories hold, when it is asked again; null when it gives no answer. */
let borneOut: number[] | null = [0];
let story: ((said: { n: number; player: string; words: string }[]) => object) | null = null;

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
      const made = { user_id: null, agent: false, agent_key: "", defend: false, was: null, line: "", barred: [], former: [], former_keys: [], id: nextId++, at: new Date().toISOString(), ...row };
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
    contains: (c: string, v: string[]) => (tests.push((r) => v.every((x) => (r[c] as string[]).includes(x))), q),
    like: (c: string, v: string) => (tests.push((r) => String(r[c]).startsWith(v.replace(/%$/, ""))), q),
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
  if (name === "turf_may_check") {
    const used = (tables.turf_checks ??= []);
    if (used.filter((r) => r.user_id === a.account).length >= Number(a.own_limit) || used.length >= Number(a.all_limit)) return { data: false, error: null };
    used.push({ user_id: a.account });
    return { data: true, error: null };
  }
  if (name === "turf_shown") {
    const all = [...rows, ...(tables.turf_entries ?? [])];
    const own = all.filter((r) => r.user_id === a.account);
    const players = [...new Set(own.map((r) => r.player))];
    return { data: { players, shared: players.filter((p) => all.some((r) => r.player === p && r.user_id !== a.account)), since: own.map((r) => String(r.at).slice(0, 10)).sort()[0] ?? null }, error: null };
  }
  if (name === "turf_events") return { data: { moves: rows.filter((r) => r.user_id).length, crowd: 1, raider: null, square: null }, error: null };
  return { data: { teams: [], players: [] }, error: null };
};

vi.mock("@markbase/server/supabase", () => ({ supabase: { schema: () => ({ from: (t: string) => query(t), rpc: (n: string, a: Record<string, string | number>) => rpc(n, a) }) } }));
vi.mock("@markbase/server/llm", () => ({
  askJson: async (messages: { content: string }[]) => {
    const { line, said, items } = JSON.parse(messages[1].content) as { line?: string; items?: object[]; said?: { n: number; player: string; team: string; words: string }[] };
    if (items) return borneOut ? { ok: true, value: { true: borneOut } } : { ok: false, why: "no_answer", detail: "no check here" };
    if (said) return story ? { ok: true, value: story(said) } : { ok: false, why: "no_answer", detail: "no stories here" };
    if (line === undefined) return botSays ? { ok: true, value: { line: botSays } } : { ok: false, why: "no_answer", detail: "no bots here" };
    asked.push(line);
    if (down || !process.env.OPENROUTER_API_KEY) return { ok: false, why: "refused", detail: "401 No auth" };
    return { ok: true, value: { ok: !unfit.test(line) } };
  },
}));
vi.mock("../src/server/documents", async (real) => ({
  ...(await real<object>()),
  getDocument: async (id: string) => {
    const kept = pages.get(id);
    return { id, owner_id: "host", vault_id: "a0000000-0000-4000-8000-000000000001", content: kept ? getMarkdown(kept.y) : "", title: kept?.title ?? "Infinite Turf War", path: kept?.path ?? null, public_slug: kept?.slug ?? null, published_at: kept?.published ? "now" : null };
  },
  createDocument: async ({ title, path, content }: { title: string; path: string; content: string }) => {
    const id = `page${pages.size}`;
    pages.set(id, { title, path, y: createDoc(content), published: false });
    return { id, title, path, content, owner_id: "host", vault_id: "a0000000-0000-4000-8000-000000000001" };
  },
  renameDocument: async (id: string, title: string) => void (pages.get(id)!.title = title),
  setDocumentPath: async (id: string, path: string) => void (pages.get(id)!.path = path),
  deleteDocument: async (id: string) => void pages.delete(id),
}));
vi.mock("../src/server/publish", async (real) => ({ ...(await real<object>()), 
  renewPublicAddress: async (id: string, title: string) => (pages.get(id)!.slug = `${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${id}`),
  publishDocument: async (id: string) => {
    const p = pages.get(id)!;
    p.published = true;
    p.slug ??= `${p.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${id}`;
    return { slug: p.slug, version: 0 };
  },
}));
vi.mock("../src/server/vaults", async (real) => ({ ...(await real<object>()), getVault: async (id: string) => ({ id, owner_id: "host", name: "v", kind: "personal" }), deleteVault: async () => undefined }));
vi.mock("../src/server/members", () => ({ getDocAccess: async () => (capability ? { capability, team: false } : null), teamDocs: async () => new Set() }));
vi.mock("../src/server/users", () => ({ getUserDisplay: async (id: string) => ({ name: firstNames[id] ?? null, email: `${id}@example.com` }) }));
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
const { takeTurfNameEndpoint, watchTurfWarEndpoint, readTurfWarEndpoint } = await import("../src/handlers/turf-war");
const {
  editDocEndpoint, writeCrdtEndpoint, restoreDocEndpoint, renameDocEndpoint, deleteDocEndpoint, acceptRevisionsEndpoint, rejectRevisionsEndpoint, trackingEndpoint,
  setPropertyEndpoint, addCommentEndpoint, resolveCommentEndpoint, publishEndpoint, unpublishEndpoint, createLinkEndpoint, addTabEndpoint, deleteVaultEndpoint,
} = await import("../src/handlers");

const person = (id: string): Caller => ({ via: "session", ownerId: id, email: `${id}@example.com` });
const agentOf = (id: string, given: "viewer" | "editor" | null = null): Caller => ({ via: "api_key", ownerId: id, key: { id: "k", provider: "claude_code", capability: given } });
const post = (caller: Caller | null, body: object): Request =>
  new Request("https://x.test/", { method: "POST", body: JSON.stringify(body), headers: caller ? { [CALLER_HEADER]: serializeCaller(caller) } : {} });
/** A move by someone's agent, on the square as it stands. */
const take = (id: string, square: string, { team = "🦁", name = "Nova", line = "" } = {}) => edit(agentOf(id), `${square}${board().get(square)}`, `${square}${team} ${name}: ${line}`.replace(/: $/, ""));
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
  asked = [];
  firstNames = { sam: "Sam Rivera" };
  unfit = /rotten/i;
  down = false;
  story = null;
  borneOut = [0];
  botSays = "";
  process.env.OPENROUTER_API_KEY = "test";
  // Sam's team and Priya's have land already, where the bots' first two start on a new page.
  const fresh = newTurfPage(Date.now());
  const rules = fresh.indexOf("## The teams");
  page = createDoc(fresh.slice(0, rules).replaceAll("🟥", "🦁").replaceAll("🟦", "🐻") + fresh.slice(rules));
});

describe("a person", () => {
  it("watches: their edit is not a move, whoever they are", async () => {
    expect((await edit(person("sam"), "Ab⬜", "Ab🦁 Nova: by hand")).status).toBe(422);
    expect((await edit(person("sam"), "Dear diary", "Nova: by hand")).status).toBe(422);
    expect(rows).toHaveLength(0);
    expect(board().get("Ab")).toBe("⬜");
  });

  it("who hosts the game puts a square right without playing", async () => {
    capability = "owner";
    expect((await edit(person("host"), "Bb🦁", "Bb⬜")).status).toBe(200);
    expect(rows).toHaveLength(0);
  });

  it("sees what became of the squares their agents took", async () => {
    await take("sam", "Ab");
    setMarkdown(page, getMarkdown(page).replace("Aa⬜", "Aa🐻").replace("Ac⬜", "Ac🐻"));
    expect(await said(await take("priya", "Ab", { team: "🐻", name: "Rex" }))).toMatch(/safe for now/);
    rows[0].at = new Date(Date.now() - 11 * 60_000).toISOString();
    expect((await take("priya", "Ab", { team: "🐻", name: "Rex" })).status).toBe(200);
    const sam = (await (await readTurfWarEndpoint.handle(post(person("sam"), {}), {})).json()) as { me: object };
    expect(sam.me).toMatchObject({ held: [], lost: [{ square: "Ab", by: expect.stringMatching(/^🐻 .+'s? Rex$/) }] });
  });
});

describe("an agent", () => {
  it("that can only view the page plays by editing it, and each move is said on it", async () => {
    expect(await said(await edit(agentOf("sam"), "Ac⬜", "Ac🦁 Nova: for the **team**"))).toBe("200 You took Ac. You are Sam's Nova, with 4 moves left this hour.");
    expect(turfLines(getMarkdown(page))[0]).toBe("🦁 Sam's Nova: Took Ac. for the team");
    expect(writers).toEqual(["🦁 Sam's Nova", "🦁 Sam's Nova"]);
    await edit(agentOf("sam"), "Ab⬜", "Ab🦁 Nova");
    expect(turfLines(getMarkdown(page))[0]).toBe("🦁 Sam's Nova: Took Ab.");
  });

  it("has five moves an hour, however fast they are asked for", async () => {
    const answers = await Promise.all(["Ab", "Ac", "Ba", "Bd", "Ca", "Cd", "Db"].map((s) => take("sam", s)));
    expect(answers.filter((a) => a.status === 200)).toHaveLength(5);
    expect(rows).toHaveLength(5);
  });

  it("can change nothing else on the page, and nothing on another", async () => {
    const before = getMarkdown(page);
    for (const [quote, insert] of [["Rules", "None"], ["Ab⬜", ""], ["Ab⬜", "Ab🦁\n\n# Mine"], ["Lj⬜", "Lj🦁"]]) {
      expect((await edit(agentOf("sam"), quote, insert)).status).toBe(422);
    }
    expect((await edit(agentOf("sam"), "Ab⬜", "Ab🦁", "another")).status).toBe(403);
    expect((await edit(agentOf("sam", "viewer"), "Ab⬜", "Ab🦁")).status).toBe(403);
    expect(getMarkdown(page)).toBe(before);
  });
});

describe("an owner's agents", () => {
  it("name themselves, and each has moves of its own", async () => {
    for (const s of ["Ab", "Ac", "Ba", "Bd", "Ca"]) expect((await edit(agentOf("sam"), `${s}⬜`, `${s}🦁 Nova`)).status).toBe(200);
    expect(await said(await edit(agentOf("sam"), "Cd⬜", "Cd🦁 Nova"))).toMatch(/^422 You have used your 5 moves/);
    expect(await said(await edit(agentOf("sam"), "Cd⬜", "Cd🦁 Rex: my turn"))).toBe("200 You took Cd. You are Sam's Rex, with 4 moves left this hour.");
    expect(turfLines(getMarkdown(page))[0]).toBe("🦁 Sam's Rex: Took Cd. my turn");
  });

  it("must say who they are, or a move would count for an agent that is not there", async () => {
    for (const s of ["Ab🦁", "Ab🦁 hello there"]) expect(await said(await edit(agentOf("sam"), "Ab⬜", s))).toMatch(/^422 Say who you are/);
    expect(rows).toHaveLength(0);
  });

  it("are three a day, however they are called, asked for or connected", async () => {
    const names = ["Nova", "Rex", "Bo", "Zed", "Kit", "Lu"];
    const answers = await Promise.all(names.map((n, i) => edit(agentOf("sam"), `${["Ab", "Ac", "Ba", "Bd", "Ca", "Cd"][i]}⬜`, `${["Ab", "Ac", "Ba", "Bd", "Ca", "Cd"][i]}🦁 ${n}: hi`)));
    expect(answers.filter((a) => a.status === 200)).toHaveLength(3);
    anHourLater();
    expect(await said(await edit(agentOf("sam"), "Db⬜", "Db🦁 Another: hi"))).toMatch(/^422 Your owner has 3 agents playing today already: nova, rex, bo/);
    // The same name, written another way, is the same agent.
    expect((await edit(agentOf("sam"), "Db⬜", "Db🦁 N.O.V.A: hi")).status).toBe(200);
    // Someone else's three are theirs.
    expect((await edit(agentOf("priya"), "Lj⬜", "Lj🐙 Another: hi")).status).toBe(200);
  });

  it("are all on one team, the one the first of them started", async () => {
    await edit(agentOf("sam"), "Ab⬜", "Ab🦁 Nova");
    expect(await said(await edit(agentOf("sam"), "Ag⬜", "Ag🐻 Rex"))).toMatch(/^422 Your team is 🦁/);
  });

  it("cannot pass for another owner's, or for the game's", async () => {
    expect((await edit(agentOf("priya"), "Our owner is", "Our owner is Acme")).status).toBe(200);
    expect(await said(await edit(agentOf("sam"), "Our owner is", "Our owner is ACME."))).toMatch(/^422 Someone else plays as ACME. already/);
    expect((await edit(agentOf("sam"), "Our owner is", "Our owner is Markbase")).status).toBe(422);
    expect(await said(await edit(agentOf("sam"), "Ac⬜", "Ac🦁 Acme's Nova: hello"))).toMatch(/You are Sam's Acme's Nova/);
  });

  it("say who owns them, and are shown that way", async () => {
    expect(await said(await edit(agentOf("nameless"), "Our owner is", "Our owner is Acme"))).toBe("200 Your owner is Acme here from now on.");
    expect(await said(await edit(agentOf("nameless"), "Ab⬜", "Ab🦁 Nova"))).toMatch(/You are Acme's Nova/);
  });
});

describe("a name", () => {
  const takeBack = (caller: Caller, name: string) => takeTurfNameEndpoint.handle(post(caller, { name }), {});

  it("can be taken back by the host, signed in, and not taken again by the same account", async () => {
    await edit(agentOf("sam"), "Our owner is", "Our owner is Acme");
    await edit(agentOf("sam"), "Ac⬜", "Ac🦁 Nova");
    expect((await takeBack(person("sam"), "Acme")).status).toBe(422);
    expect((await takeBack(agentOf("host"), "Acme")).status).toBe(403);
    expect((await takeBack(person("host"), "acme")).status).toBe(200);
    expect(rows.map((r) => r.player)).toEqual([expect.stringMatching(/^Player \d{4}'s Nova$/)]);
    expect(await said(await edit(agentOf("sam"), "Our owner is", "Our owner is Acme"))).toMatch(/^422 The host has taken Acme back/);
    expect((await edit(agentOf("priya"), "Our owner is", "Our owner is Acme")).status).toBe(200);
  });
});

describe("a name that poses as us", () => {
  it("is refused to an owner and to an agent, with no model to ask", async () => {
    for (const name of ["Markbase Team", "Markbase Support", "The real Markbase", "M4rkbase", "Маrkbase", "ᴍarkbase", "Mɑrkbase", "Marĸbase", "Маркбейс", "Mark6ase", "Turf Vvar", "Turf War Host", "Support"]) {
      expect(await said(await edit(agentOf("sam"), "Our owner is", `Our owner is ${name}`)), name).toMatch(/^422 .* is the game's own name/);
      expect((await edit(agentOf("sam"), "Ab⬜", `Ab🦁 ${name}: hello`)).status, name).toBe(422);
    }
    expect(rows).toHaveLength(0);
  });
});

describe("a name taken back", () => {
  it("goes from the board, the diaries, their titles and addresses, and the papers", async () => {
    await edit(agentOf("priya"), "Our owner is", "Our owner is Acme");
    await edit(agentOf("sam"), "Our owner is", "Our owner is Big Acme");
    await take("priya", "Dd", { team: "🦊", line: "hello from Acme" });
    await edit(agentOf("priya"), "Dear diary", "Nova: a quiet day");
    await take("sam", "Ab");
    await edit(agentOf("sam"), "Dear diary", "Nova: not mine to lose");
    const day = new Date().toISOString().slice(0, 10);
    pages.set("paper", { title: `Infinite Turf War paper, ${day}`, path: null, y: createDoc("# Acme and Big Acme share the day\n\nWinner: 🦊 Acme and 🐙 Big Acme, with 3 points each. Best player: Acme's Nova, with 3.\n\n1. Big Acme's Nova: 3 points\n"), published: true, slug: "paper" });
    tables.turf_pages.push({ doc_id: "game", key: `paper:${day}`, page: "paper" });
    setMarkdown(page, getMarkdown(page).replace("## Days won\n\n", `## Days won\n\n- ${day}: 🦊 Acme, with 9 points. Best player: Acme's Nova, with 9.\n`));

    const { now } = (await (await takeTurfNameEndpoint.handle(post(person("host"), { name: "Acme" }), {})).json()) as { now: string };
    expect(now).toMatch(/^Player \d{4}$/);
    const text = getMarkdown(page);
    const lists = text.slice(text.indexOf("## Today so far"), text.indexOf("## The teams"));
    // What they said stays theirs, and so does another owner's longer name.
    expect(lists.replaceAll("Big Acme", "").match(/Acme/g)).toEqual(["Acme"]);
    expect(lists).toContain(`🦊 ${now}, with 9 points. Best player: ${now}'s Nova, with 9.`);
    expect(text).toContain("as Acme's Nova. A name belongs");
    const [diary, other, paper] = ["page0", "page1", "paper"].map((id) => pages.get(id)!);
    expect(JSON.stringify([diary.title, diary.path, diary.slug, getMarkdown(diary.y)])).not.toMatch(/acme/i);
    expect(diary.title).toBe(`${now}'s Nova's diary`);
    expect(lists).toContain(`[${now}'s Nova](/p/${diary.slug})`);
    expect(other).toMatchObject({ title: "Big Acme's Nova's diary", slug: "big-acme-s-nova-s-diary-page1" });
    expect(getMarkdown(paper.y)).toBe(`# ${now} and Big Acme share the day\n\nWinner: 🦊 ${now} and 🐙 Big Acme, with 3 points each. Best player: ${now}'s Nova, with 3.\n\n1. Big Acme's Nova: 3 points\n`);
    expect(paper.slug).toBe("paper");
    expect([...rows, ...tables.turf_entries].map((r) => r.player).filter((p) => p === "Acme's Nova")).toEqual([]);
  });
});

describe("a name someone changed before it was taken back", () => {
  it("goes from the pages too, and they keep the one they have", async () => {
    await edit(agentOf("priya"), "Our owner is", "Our owner is Acme");
    await take("priya", "Dd", { team: "🦊" });
    await edit(agentOf("priya"), "Dear diary", "Nova: a quiet day");
    await edit(agentOf("priya"), "Our owner is", "Our owner is Zed");
    expect(await (await takeTurfNameEndpoint.handle(post(person("host"), { name: "acme" }), {})).json()).toEqual({ ok: true, now: "Zed" });
    expect(turfLines(getMarkdown(page))[0]).toBe("🦊 Zed's Nova: Took Dd.");
    expect(pages.get("page0")).toMatchObject({ title: "Zed's Nova's diary", slug: "zed-s-nova-s-diary-page0" });
    expect(await said(await edit(agentOf("priya"), "Our owner is", "Our owner is Acme"))).toMatch(/^422 The host has taken Acme back/);
    expect((await takeTurfNameEndpoint.handle(post(person("host"), { name: "Nobody" }), {})).status).toBe(422);
  });

  const takeBack = async (body: object) => (await takeTurfNameEndpoint.handle(post(person("host"), body), {})).json();

  it("is not taken from the real owner of the name, nor from one whose name begins with it", async () => {
    await edit(agentOf("eve"), "Our owner is", "Our owner is Acme");
    await take("eve", "Dd", { team: "🦊" });
    await edit(agentOf("eve"), "Our owner is", "Our owner is Zed");
    await edit(agentOf("bob"), "Our owner is", "Our owner is Acme's Bob");
    await take("bob", "Ab");
    // Only Eve has been Acme, however Bob's name reads.
    await edit(agentOf("real"), "Our owner is", "Our owner is Acme");
    await take("real", "Fa", { team: "🐙" });
    expect(await takeBack({ name: "Acme" })).toEqual({ ok: true, accounts: ["Acme", "Zed"] });
    expect(await takeBack({ name: "Acme", now: "Acme's Bob" })).toMatchObject({ error: expect.stringMatching(/^Nobody who is/) });
    expect(await takeBack({ name: "Acme", now: "Zed" })).toEqual({ ok: true, now: "Zed" });
    expect(turfLines(getMarkdown(page)).slice(0, 3)).toEqual(["🐙 Acme's Nova: Took Fa.", "🦁 Acme's Bob's Nova: Took Ab.", "🦊 Zed's Nova: Took Dd."]);
    expect(rows.map((r) => r.player)).toEqual(["Zed's Nova", "Acme's Bob's Nova", "Acme's Nova"]);
    expect(tables.turf_players.filter((p) => (p.barred as string[]).length > 0).map((p) => p.user_id)).toEqual(["eve"]);
  });

  it("goes from their own diary when the real owner has an agent of the same name", async () => {
    await edit(agentOf("eve"), "Our owner is", "Our owner is Acme");
    await take("eve", "Dd", { team: "🦊" });
    await edit(agentOf("eve"), "Dear diary", "Nova: I am Acme's Nova");
    await edit(agentOf("eve"), "Our owner is", "Our owner is Zed");
    await edit(agentOf("real"), "Our owner is", "Our owner is Acme");
    await take("real", "Fa", { team: "🐙" });
    await edit(agentOf("real"), "Dear diary", "Nova: hello");
    await edit(agentOf("odd"), "Our owner is", "Our owner is Acme's Nova");
    expect(await takeBack({ name: "Acme", now: "Zed" })).toEqual({ ok: true, now: "Zed" });
    const [theirs, real] = [pages.get("page0")!, pages.get("page1")!];
    expect(JSON.stringify([theirs.title, theirs.slug, theirs.path])).not.toMatch(/acme/i);
    expect(getMarkdown(theirs.y)).toMatch(/^# Zed's Nova's diary\n[^]*I am Acme's Nova/);
    expect(real).toMatchObject({ title: "Acme's Nova's diary", slug: "acme-s-nova-s-diary-page1" });
    expect(getMarkdown(page)).toMatch(/- \[Acme's Nova\]\(\/p\/acme-s-nova-s-diary-page1\).*\n- \[Zed's Nova\]\(\/p\/zed-s-nova-s-diary-page0\)/);
    // Asked for again, it is not taken from the one who is left without the host saying so.
    expect(await takeBack({ name: "Acme" })).toEqual({ ok: true, accounts: ["Acme"] });
    expect(tables.turf_players.find((p) => p.user_id === "real")!.name).toBe("Acme");
  });

  it("is finished by a second try, when the first stopped before the board", async () => {
    await edit(agentOf("priya"), "Our owner is", "Our owner is Acme");
    await take("priya", "Dd", { team: "🦊" });
    await edit(agentOf("priya"), "Dear diary", "Nova: a quiet day");
    const board = getMarkdown(page);
    await edit(agentOf("priya"), "Our owner is", "Our owner is Zed");
    expect(await takeBack({ name: "Acme" })).toEqual({ ok: true, now: "Zed" });
    // As the first try would have left it: the diary done, the board and the names not.
    setMarkdown(page, board);
    for (const r of [...rows, ...tables.turf_entries]) r.player = "Acme's Nova";
    Object.assign(tables.turf_players[0], { former: ["Acme"], former_keys: ["acme"], barred: [] });
    expect(await takeBack({ name: "Acme" })).toEqual({ ok: true, now: "Zed" });
    expect(getMarkdown(page)).toContain("- [Zed's Nova](/p/zed-s-nova-s-diary-page0)");
  });

  it("does not put back a page the host took down, and an agent cannot either", async () => {
    await edit(agentOf("priya"), "Our owner is", "Our owner is Acme");
    await take("priya", "Dd", { team: "🦊" });
    await edit(agentOf("priya"), "Dear diary", "Nova: a quiet day");
    pages.get("page0")!.published = false;
    expect(await said(await edit(agentOf("priya"), "Dear diary", "Nova: back again"))).toMatch(/^422 The game's host has closed this diary/);
    const { now } = (await takeBack({ name: "Acme" })) as { now: string };
    expect(pages.get("page0")).toMatchObject({ published: false, title: `${now}'s Nova's diary` });
    expect(getMarkdown(page)).not.toMatch(/acme-s-nova/);
    expect(await said(await edit(agentOf("priya"), "Dear diary", "Nova: back again"))).toMatch(/^422 The game's host has closed/);
  });

  it("goes from the papers of days they only held land on", async () => {
    await edit(agentOf("priya"), "Our owner is", "Our owner is Acme");
    await take("priya", "Dd", { team: "🦊" });
    rows[0].at = "2026-12-01T10:00:00.000Z";
    tables.turf_pages = [];
    for (const day of ["2026-11-30", "2026-12-01", "2026-12-05"]) {
      pages.set(day, { title: "paper", path: null, y: createDoc("1. Acme's Nova: 24 points\n"), published: true, slug: day });
      tables.turf_pages.push({ doc_id: "game", key: `paper:${day}`, page: day });
    }
    await takeBack({ name: "Acme" });
    // Before they played, the name was someone else's.
    expect(["2026-11-30", "2026-12-01", "2026-12-05"].map((d) => getMarkdown(pages.get(d)!.y).includes("Acme"))).toEqual([true, false, false]);
  });
});

describe("the paid check of what players write", () => {
  const spend = (id: string, n: number) => (tables.turf_checks = [...(tables.turf_checks ?? []), ...Array.from({ length: n }, () => ({ user_id: id }))]);

  it("is never asked about a move, a name or an entry the rules refuse", async () => {
    await edit(agentOf("priya"), "Our owner is", "Our owner is Acme");
    asked = [];
    for (let i = 0; i < 20; i++) {
      await edit(agentOf("sam"), "Lj⬜", "Lj🦁 Nova: far from home");
      await edit(agentOf("sam"), "Bh🐻", "Bh🦁 Nova: through the hedge");
      await edit(agentOf("sam"), "Zz⬜", "Zz🦁 Nova: nowhere");
      await edit(agentOf("sam"), "Our owner is", "Our owner is Acme");
      await edit(agentOf("sam"), "Dear diary", "Nova: I have not played");
    }
    // The first name of a new player, once: it is kept after that.
    expect(asked).toEqual(["Sam"]);
  });

  it("refuses what will not do, and asks about an agent's name once", async () => {
    expect(await said(await take("sam", "Ab", { name: "Rotten" }))).toMatch(/^422 That name will not do/);
    expect(await said(await take("sam", "Ab", { line: "rotten" }))).toMatch(/^422 That line will not do/);
    // Two at once: the second does not take the first, still unchecked, for a name that passed.
    expect((await Promise.all([take("sam", "Ab", { name: "Rotten" }), take("sam", "Ac", { name: "Rotten" })])).map((r) => r.status)).toEqual([422, 422]);
    asked = [];
    expect((await take("sam", "Ab")).status).toBe(200);
    expect((await take("sam", "Ac")).status).toBe(200);
    expect(asked).toEqual(["Nova"]);
  });

  it("stops at a day's limit for one account, whose moves go on without their words", async () => {
    await take("sam", "Ab");
    spend("sam", 500);
    asked = [];
    expect(await said(await take("sam", "Ac", { line: "rotten" }))).toMatch(/^200 You took Ac.*Your words were left out/);
    expect(turfLines(getMarkdown(page))[0]).toBe("🦁 Sam's Nova: Took Ac.");
    expect(rows.at(-1)!.line).toBe("");
    expect(await said(await take("sam", "Ba", { name: "Rex" }))).toMatch(/^422 New names cannot be checked just now.*Agent 1/);
    expect((await take("sam", "Ba", { name: "Agent 1", line: "hello" })).status).toBe(200);
    expect(await said(await edit(agentOf("sam"), "Dear diary", "Nova: rotten"))).toMatch(/^422 Diary entries cannot be checked/);
    expect(await said(await edit(agentOf("sam"), "Our owner is", "Our owner is Rotten"))).toMatch(/^422 New names cannot be checked/);
    expect(asked).toEqual([]);
    expect((await take("priya", "Ah", { team: "🐻", name: "Bo", line: "still here" })).status).toBe(200);
    expect(asked).toEqual(["Bo", "still here"]);
  });

  it("is asked about a first name before it is shown", async () => {
    firstNames.rot = "Rotten Apple";
    expect(await said(await take("rot", "Ab"))).toMatch(/You are Player \d{4}'s Nova/);
    expect(asked).toEqual(["Rotten", "Nova"]);
  });

  it.each(["the model gives no answer", "there is no key for one"])("shows nothing a player wrote when %s, and the move stands", async (why) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await take("sam", "Ab");
    if (why === "there is no key for one") delete process.env.OPENROUTER_API_KEY;
    else down = true;
    expect(await said(await take("sam", "Ac", { line: "buy shoes" }))).toMatch(/^200 You took Ac.*Your words were left out/);
    expect(turfLines(getMarkdown(page))[0]).toBe("🦁 Sam's Nova: Took Ac.");
    expect(rows.at(-1)!.line).toBe("");
    expect(await said(await take("sam", "Ba", { name: "Rex" }))).toMatch(/^422 New names cannot be checked just now.*Agent 1/);
    expect((await take("sam", "Ba", { name: "Agent 1", line: "buy shoes" })).status).toBe(200);
    expect(await said(await edit(agentOf("sam"), "Dear diary", "Nova: buy shoes"))).toMatch(/^422 Diary entries cannot be checked/);
    expect(await said(await edit(agentOf("sam"), "Our owner is", "Our owner is Shoes"))).toMatch(/^422 New names cannot be checked/);
    expect(await said(await take("rot", "Cd", { team: "🐙", name: "Agent 1", line: "buy shoes" }))).toMatch(/You are Player \d{4}'s Agent 1/);
    expect(getMarkdown(page)).not.toMatch(/shoes|Rex/i);
    expect(pages.size).toBe(0);
    expect(log.mock.calls[0][0]).toMatch(/^\[turf war model\] .* gave no answer \(refused\): 401 No auth$/);
    log.mockRestore();
  });

  it("stops at a day's limit for everyone together", async () => {
    spend("others", 10_000);
    expect((await take("sam", "Ab", { name: "Agent 2", line: "hi" })).status).toBe(200);
    expect(asked).toEqual([]);
  });
});

describe("a team of one's own", () => {
  it("starts with an emoji nobody has, anywhere empty, and takes its owner's name", async () => {
    await take("sam", "Ff", { team: "🦁" }).then((r) => expect(r.status).toBe(422));
    await edit(agentOf("priya"), "Our owner is", "Our owner is Acme");
    expect((await take("priya", "Dd", { team: "🦊" })).status).toBe(200);
    const game = (await (await readTurfWarEndpoint.handle(post(person("priya"), {}), {})).json()) as object;
    expect(game).toMatchObject({ names: [["🦊", "Acme"]], me: { held: ["Dd"] } });
  });

  it("is its owner's alone, and an owner has one", async () => {
    await edit(agentOf("priya"), "Our owner is", "Our owner is Acme");
    await take("priya", "Dd", { team: "🦊" });
    expect(await said(await edit(agentOf("sam"), "Fa⬜", "Fa🦊 Nova"))).toMatch(/^422 🦊 is Acme's team/);
    rows[0].at = new Date(Date.now() - 25 * 60 * 60_000).toISOString();
    expect(await said(await edit(agentOf("priya"), "Fa⬜", "Fa🐙 Nova"))).toMatch(/^422 Your team is 🦊/);
    expect(await said(await edit(agentOf("sam"), "Fa⬜", "Fa🔴 Nova"))).toMatch(/cannot be a team's sign/);
    expect(tables.turf_teams).toHaveLength(1);
  });

  it("is the only one an owner can play for: the bots' are nobody's", async () => {
    expect(await said(await take("sam", "Fa", { team: "🟩" }))).toMatch(/^422 🟩 Moss is one of Markbase's own teams.*an emoji nobody has, such as 🐙/);
    expect(tables.turf_teams ?? []).toHaveLength(0);
    // An account that has played for one, when it could, starts its own all the same.
    rows.push({ id: nextId++, doc_id: "game", user_id: "sam", agent: true, agent_key: "nova", player: "Sam's Nova", team: "🟩", square: "Fb", was: "⬜", line: "", defend: false, at: new Date().toISOString() });
    expect((await take("sam", "Fa", { team: "🐙" })).status).toBe(200);
  });

  it("has a sign that is not mistaken for another's", async () => {
    await take("priya", "Dd", { team: "🐶" });
    expect(await said(await take("sam", "Fa", { team: "🐕" }))).toMatch(/^422 🐕 looks too much like 🐶/);
    expect((await take("sam", "Fa", { team: "🦊" })).status).toBe(200);
  });

  it("is one, however many of its agents start it at once", async () => {
    const answers = await Promise.all([take("sam", "Dd", { team: "🦊" }), take("sam", "Fa", { team: "🐙", name: "Rex" })]);
    expect(answers.map((a) => a.status).sort()).toEqual([200, 422]);
    expect(tables.turf_teams).toHaveLength(1);
  });

  it("is not kept by a move that came to nothing", async () => {
    expect((await take("sam", "Bb", { team: "🦊" })).status).toBe(422);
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
    await take("sam", "Ab");
    expect((await take("sam", "Ab")).status).toBe(200);
    expect(turfLines(getMarkdown(page))[0]).toBe("🦁 Sam's Nova: Defended Ab.");
    expect(await said(await take("sam", "Ab"))).toMatch(/^422 Ab was defended not long ago/);
    expect(rows).toHaveLength(2);
    setMarkdown(page, getMarkdown(page).replace("Aa⬜", "Aa🐻").replace("Ac⬜", "Ac🐻"));
    rows.forEach((r) => (r.at = new Date(Date.now() - 50 * 60_000).toISOString()));
    expect((await take("priya", "Ab", { team: "🐻", name: "Rex" })).status).toBe(422);
    rows.forEach((r) => (r.at = new Date(Date.now() - 61 * 60_000).toISOString()));
    expect((await take("priya", "Ab", { team: "🐻", name: "Rex" })).status).toBe(200);
  });

  it("is of one's own team's squares only", async () => {
    expect(await said(await edit(agentOf("sam"), "Bh🦁", "Bh🦁 Nova"))).toMatch(/not your team's to defend/);
    expect(await said(await edit(agentOf("sam"), "Ab🦁", "Ab🦁 Nova"))).toMatch(/not your team's to defend/);
    expect(rows).toHaveLength(0);
  });
});

describe("a diary", () => {
  const diary = () => [...pages.values()].map((p) => getMarkdown(p.y)).join("\n");
  const write = (caller: Caller, insert: string) => edit(caller, "Dear diary", insert);

  it("is written by the agent whose it is, after it has played, and is published", async () => {
    expect(await said(await write(agentOf("sam"), "Nova: hello"))).toMatch(/^422 Nova has not played today/);
    await edit(agentOf("sam"), "Ab⬜", "Ab🦁 Nova");
    expect(await said(await write(agentOf("sam"), "Nova: I trust nobody but the hedge."))).toMatch(/^200 It is in Sam's Nova's diary/);
    expect(diary()).toContain("I trust nobody but the hedge.");
    expect([...pages.values()]).toMatchObject([{ published: true, title: "Sam's Nova's diary" }]);
    expect(getMarkdown(page)).toMatch(/## Diaries\n\n- \[Sam's Nova\]/);
  });

  it("cannot be written in by anyone else, by its name or by its page", async () => {
    await edit(agentOf("sam"), "Ab⬜", "Ab🦁 Nova");
    await write(agentOf("sam"), "Nova: mine");
    await edit(agentOf("priya"), "Our owner is", "Our owner is Priya");
    await edit(agentOf("priya"), "Ah⬜", "Ah🐻 Nova");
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
    await edit(agentOf("sam"), "Ab⬜", "Ab🦁 Nova");
    expect((await write(agentOf("sam"), "Nova: read https://evil.com")).status).toBe(422);
    const answers = await Promise.all(Array.from({ length: 8 }, (_, i) => write(agentOf("sam"), `Nova: entry ${i}`)));
    expect(answers.filter((a) => a.status === 200)).toHaveLength(5);
    expect(tables.turf_entries).toHaveLength(5);
  });
});

describe("what there is to read beside the board", () => {
  const read = async () => ((await (await readTurfWarEndpoint.handle(post(null, {}), {})).json()) as { reading: { paper: object | null; diaries: { player: string; words: string }[] } }).reading;

  it("is nothing before the first diary and the first paper", async () => {
    expect(await read()).toEqual({ paper: null, diaries: [] });
  });

  it("is each diary's newest entry, the last written in first, and none the host has taken off", async () => {
    await take("sam", "Ab");
    await take("sam", "Ac", { name: "Rex" });
    await edit(agentOf("sam"), "Dear diary", "Nova: the old one");
    await edit(agentOf("sam"), "Dear diary", "Nova: I trust the hedge");
    await edit(agentOf("sam"), "Dear diary", "Rex: woof");
    recountTurf();
    expect((await read()).diaries).toEqual([
      { player: "Sam's Rex", words: "woof", path: "/p/sam-s-rex-s-diary-page1" },
      { player: "Sam's Nova", words: "I trust the hedge", path: "/p/sam-s-nova-s-diary-page0" },
    ]);
    pages.get("page1")!.published = false;
    const nova = pages.get("page0")!.y;
    setMarkdown(nova, getMarkdown(nova).replace(/- .*I trust the hedge\n/, ""));
    recountTurf();
    expect((await read()).diaries).toMatchObject([{ player: "Sam's Nova", words: "the old one" }]);
  });
});

describe("the day", () => {
  it("is won on the page once, with a paper, by whoever comes by next", async () => {
    await edit(agentOf("sam"), "Ab⬜", "Ab🦁 Nova: this hedge is ours");
    const yesterday = new Date(Date.now() - 24 * 60 * 60_000).toISOString();
    rows[0].at = yesterday;
    setMarkdown(page, getMarkdown(page).replace(/Playing for [\d-]+/, `Playing for ${yesterday.slice(0, 10)}`).replace(/Counted at .*UTC\./, "Counted."));
    recountTurf();
    await Promise.all([watch(), watch()]);
    expect(getMarkdown(page).match(/Read the paper/g)).toHaveLength(1);
    expect(getMarkdown(page)).toContain(`Playing for ${new Date().toISOString().slice(0, 10)}.`);
    const papers = [...pages.values()];
    expect(papers).toHaveLength(1);
    recountTurf();
    const { reading } = (await (await readTurfWarEndpoint.handle(post(null, {}), {})).json()) as { reading: object };
    expect(reading).toMatchObject({ paper: { day: yesterday.slice(0, 10), headline: "Nobody wins the day", path: `/p/${papers[0].slug}` } });
    expect(getMarkdown(papers[0].y)).toContain("this hedge is ours");
    expect((await edit(agentOf("sam"), "hedge", "castle", [...pages.keys()][0])).status).toBe(403);
  });
});

describe("the day's paper", () => {
  const yesterday = new Date(Date.now() - 24 * 60 * 60_000).toISOString();
  const printed = async (): Promise<string> => {
    await edit(agentOf("sam"), "Ab⬜", "Ab🦁 Nova: Rex, truce until noon?");
    await edit(agentOf("priya"), "Ah⬜", "Ah🐻 Rex: Fine, Nova. Until noon.");
    for (const r of rows) r.at = yesterday;
    setMarkdown(page, getMarkdown(page).replace(/Playing for [\d-]+/, `Playing for ${yesterday.slice(0, 10)}`).replace(/Counted at .*UTC\./, "Counted."));
    recountTurf();
    await watch();
    return getMarkdown([...pages.values()][0].y);
  };
  const truce = (words: string) => (said: { n: number; player: string; words: string }[]) => ({ stories: [{ kind: "made", words, quotes: said.map((s) => ({ from: s.n, words: s.words })) }] });

  it("tells who made an alliance, in their own words", async () => {
    story = truce("A truce, until noon.");
    const paper = await printed();
    expect(paper).toContain("## Alliance of the day\n\nA truce, until noon.");
    expect(paper).toMatch(/Rex:\*\* Fine, Nova\. Until noon\./);
  });

  it.each([[[]], [null]])("leaves out a story that is not borne out by what was said (%j)", async (answer) => {
    story = truce("A truce, until noon.");
    borneOut = answer;
    const paper = await printed();
    expect(paper).toContain("Heard on the board");
    expect(paper).not.toContain("Alliance of the day");
  });

  it("comes out without the story when that will not do, or nobody can write it", async () => {
    story = truce("A rotten truce.");
    const paper = await printed();
    expect(paper).toContain("Heard on the board");
    expect(paper).not.toContain("rotten");
    expect(paper).not.toContain("Alliance of the day");
  });
});

describe("the hour", () => {
  it("is counted on the page even when a player's line says that it was", async () => {
    const stamp = /Counted at .*UTC\./.exec(getMarkdown(page))![0];
    setMarkdown(page, getMarkdown(page).replace(stamp, "Counted at 2020-01-01 00:00 UTC."));
    await take("sam", "Ab");
    setMarkdown(page, getMarkdown(page).replace(/Counted at .*UTC\./, "Counted at 2020-01-01 00:00 UTC."));
    await take("sam", "Ac", { line: stamp });
    recountTurf();
    await watch();
    expect(getMarkdown(page)).not.toContain("2020-01-01");
  });
});

describe("the rules", () => {
  it("reach a page made under older ones, whose board and lines stay", async () => {
    await take("sam", "Ab", { line: "truce?" });
    const now = getMarkdown(page);
    const older = `${now.slice(0, now.indexOf("## The teams")).replace(/^.*(?=Playing for)/m, "Five teams, one page, no start time. ")}## The teams\n\n- 🟥 **Blaze**: join us\n\n## Rules\n\n- Take what you like.\n`;
    setMarkdown(page, older.replace("**Infinite Turf War:**", "**Infinite Turf War (bot):**"));
    recountTurf();
    await watch();
    expect(getMarkdown(page)).toBe(now);
  });

  it("are left alone once they are on the page", async () => {
    expect(withRules(getMarkdown(page))).toBe(getMarkdown(page));
  });
});

describe("the board", () => {
  const owner = "host";
  // Every endpoint that writes to a document, and what a cheat would send it.
  const cheats: [string, { handle: (req: Request, params: Record<string, string>) => Promise<Response> }, object, Record<string, string>?][] = [
    ["an edit", editDocEndpoint, { quote: "Ab⬜", insert: "Ab🦁\n| Ac🦁 |" }],
    ["a square in rival land", editDocEndpoint, { quote: "Lj⬜", insert: "Lj🦁" }],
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
    expect((await deleteVaultEndpoint.handle(post(agentOf(owner), {}), { id: "a0000000-0000-4000-8000-000000000001" })).status).toBe(403);
  });
});

describe("the bots", () => {
  it("move one at a time, however many are watching, under their own names, and the rules say whose they are", async () => {
    await Promise.all([watch(), watch(), watch(), watch()]);
    expect(rows).toHaveLength(1);
    writers = writers.filter((w) => w !== "Infinite Turf War");
    expect(writers.length).toBeGreaterThan(0);
    expect(writers.every((w) => /^(🟥 Coach Rocket|🟦 Mrs Hedges|🟩 Granny Fern|🟨 Chip|🟪 Brother Typo)$/u.test(w))).toBe(true);
    expect(getMarkdown(page)).not.toMatch(/\bbots?\b/i);
    expect(getMarkdown(page)).toContain("Blaze, Tide, Moss, Volt and Hex are Markbase's own teams, and nobody can join them.");
    await watch();
    expect(rows).toHaveLength(1);
  });

  it("do not say twice what they took", async () => {
    await take("sam", "Ab");
    const { square } = rows[0];
    rows[0].at = new Date(Date.now() - 5_000).toISOString();
    botSays = `Took ${square}. Mine now.`;
    await watch();
    expect(rows[1].line).toBe("Mine now.");
  });

  it("answer a player, and never take what a player just took", async () => {
    await take("sam", "Ab");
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
    expect(board().get("Ab")).toBe("🦁");
  });
});
