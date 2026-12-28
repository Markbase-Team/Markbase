import { beforeEach, describe, expect, it, vi } from "vitest";
import { CALLER_HEADER, serializeCaller } from "@markbase/shared/auth";

// A document's linked files: what it links to, what links to it, and one page
// of them at a time. The database is a list of rows here; which of them a
// person may open is docs.visible_documents' own answer.

type Row = { id: string; title: string; path: string | null; updated_at: string; tab_group_id: string; position: number; content: string };
const row = (id: string, title: string, content = "", over: Partial<Row> = {}): Row => ({
  id, title, content, path: `Notes/${title}.md`, updated_at: "2026-12-01T00:00:00Z", tab_group_id: id, position: 0, ...over,
});

let rows: Row[] = [];
let filters: string[] = [];
let broken: Error | null = null;
const asked: unknown[] = [];
vi.mock("@markbase/server/supabase", () => ({
  supabase: {
    schema: () => ({
      rpc: (_name: string, args: unknown) => {
        asked.push(args);
        let naming = false;
        const query = {
          select: () => query,
          is: () => query,
          order: () => query,
          or: (filter: string) => {
            filters.push(filter);
            naming = true;
            return query;
          },
          range: async (from: number, to: number) => ({ data: broken ? null : rows.filter((r) => !naming || r.content).slice(from, to + 1), error: broken }),
        };
        return query;
      },
    }),
  },
}));
let guest = false;
vi.mock("../src/handlers/actor", () => ({
  requireDocCapability: async () => ({ ok: true, capability: "viewer", doc: { ...rows[0], vault_id: "v1" }, actor: guest ? { kind: "guest", name: "G" } : { kind: "user", userId: "u1", name: "Sam" } }),
  accountActor: vi.fn(),
}));

const { linkedDocs, namedInWikiLinks } = await import("../src/server/linked-docs");
const { linkedDocsEndpoint } = await import("../src/handlers/linked-docs");

const all = { side: null, search: "", skip: 0, most: 50 } as const;
const open = (vault_id: string | null = "v1") => ({ ...rows[0], vault_id }) as unknown as Parameters<typeof linkedDocs>[0];
const titles = (answer: { docs: { title: string }[] }) => answer.docs.map((d) => d.title);

beforeEach(() => {
  filters = [];
  asked.length = 0;
  broken = null;
  guest = false;
  rows = [
    row("plan", "Plan", "[[Roadmap]] [[Press kit]] [[Plan]] [[Not written yet]]"),
    row("kit", "Press kit", "The [[Plan]].", { updated_at: "2026-12-02T00:00:00Z" }),
    row("road", "Roadmap", "", { updated_at: "2026-12-05T00:00:00Z" }),
    row("retro", "Retro", "See [the plan](Plan.md).", { updated_at: "2026-12-04T00:00:00Z", path: null }),
    row("talk", "Talk", "The Plan, named but not linked."),
  ];
});

describe("namedInWikiLinks", () => {
  it("finds the documents by file name, for one person, and reads no vault without a link", async () => {
    rows.push(row("dream", "Pricing and billing", "", { path: "dream/birchwood-pricing.md" }));
    expect(await namedInWikiLinks("[[birchwood-pricing]] [[Nowhere]] [x](Plan.md)", "v1", "u1")).toEqual([{ name: "birchwood-pricing", id: "dream", title: "Pricing and billing" }]);
    expect(asked).toEqual([{ me: "u1", vault: "v1" }]);
    expect([await namedInWikiLinks("[x](Plan.md)", "v1", "u1"), await namedInWikiLinks("[[Plan]]", null, "u1")]).toEqual([[], []]);
    expect(asked).toHaveLength(1);
  });
});

describe("linkedDocs", () => {
  it("answers both ways first, then the last edited, and leaves out the document itself", async () => {
    const answer = await linkedDocs(open(), "u1", all);
    expect(titles(answer)).toEqual(["Press kit", "Roadmap", "Retro"]);
    expect(answer).toMatchObject({ total: 3, to: 2, from: 2, found: 3 });
    expect(answer.docs.map((d) => [d.to, d.from])).toEqual([[true, true], [true, false], [false, true]]);
    expect(asked).toEqual([{ me: "u1", vault: "v1" }, { me: "u1", vault: "v1" }]);
  });

  it("gives one side, a search and a page, with the whole count", async () => {
    expect(titles(await linkedDocs(open(), "u1", { ...all, side: "from" }))).toEqual(["Press kit", "Retro"]);
    expect(await linkedDocs(open(), "u1", { ...all, search: " PRESS " })).toMatchObject({ total: 3, found: 1 });
    expect(titles(await linkedDocs(open(), "u1", { ...all, search: "retro" }))).toEqual(["Retro"]);
    expect(titles(await linkedDocs(open(), "u1", { ...all, skip: 1, most: 1 }))).toEqual(["Roadmap"]);
  });

  it("counts a link in or to a tab as its document's", async () => {
    rows.push(row("tab2", "Second", "[[Plan]]", { tab_group_id: "road", position: 1 }));
    rows.unshift(rows.splice(0, 1)[0], row("tab3", "Third", "", { tab_group_id: "retro", position: -1 }));
    const answer = await linkedDocs(open(), "u1", all);
    expect(answer.docs.find((d) => d.id === "road")).toMatchObject({ to: true, from: true });
    expect(titles(answer)).toContain("Third");
  });

  it("reads past the thousand rows the API answers at once", async () => {
    rows = [row("plan", "Plan"), ...Array.from({ length: 1200 }, (_, i) => row(`n${i}`, `Note ${i}`, "[[Plan]]"))];
    expect(await linkedDocs(open(), "u1", { ...all, most: 5 })).toMatchObject({ total: 1200, from: 1200, to: 0 });
  });

  it("looks for the name as it is written, whatever is in it", async () => {
    rows = [row("odd", '50% "off"_\\', "", { path: null })];
    await linkedDocs(open(), "u1", all);
    expect(filters[0].split(',content')[0]).toBe('content.ilike."%50\\\\% \\"off\\"\\\\_\\\\\\\\%"');
  });

  it("has nothing for a document in no vault, and passes a failure on", async () => {
    expect(await linkedDocs(open(null), "u1", all)).toMatchObject({ total: 0, docs: [] });
    broken = new Error("down");
    await expect(linkedDocs(open(), "u1", all)).rejects.toThrow("down");
  });

  it("finds a file linked by a name that is empty", async () => {
    rows[1] = row("kit", "Press kit", "");
    expect(await linkedDocs(open(), "u1", all)).toMatchObject({ from: 1 });
  });
});

describe("GET /docs/:id/linked", () => {
  const get = async (query: string) =>
    (await linkedDocsEndpoint.handle(new Request(`https://markbase.so/api/v1/docs/plan/linked${query}`, { headers: { [CALLER_HEADER]: serializeCaller({ via: "session", ownerId: "u1", email: null }) } }), { id: "plan" })).json();

  it("takes a side, a search and a page, and ignores what is not one", async () => {
    expect(titles(await get("?side=to"))).toEqual(["Press kit", "Roadmap"]);
    expect(titles(await get("?side=from&search=retro"))).toEqual(["Retro"]);
    expect(titles(await get("?skip=1&most=1"))).toEqual(["Roadmap"]);
    expect(titles(await get("?side=up&skip=-1&most=x"))).toHaveLength(3);
  });

  it("tells a guest nothing about the vault", async () => {
    guest = true;
    expect(await get("")).toEqual({ total: 0, to: 0, from: 0, found: 0, docs: [] });
  });
});
