import type { Actor } from "../src/server/auth";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createDoc, setMarkdown } from "@markbase/shared/docs/crdt";
import { snapshot } from "@markbase/shared/docs/sync";

// A published page shows the document as it stands now — the CRDT — not the
// row's `content`, which is a mirror only some writers keep in step. The
// launch post (2026-11-12) was written in the editor, so its row still held
// the "# Launch Post" it was created with, and that is all the public page
// showed.

/** One row of docs.documents, as these queries read it. */
interface Row {
  id: string;
  title: string;
  content: string | null;
  position: number;
  tab_group_id: string;
  public_slug: string | null;
  published_at: string | null;
  updated_at: string;
  owner_id: string;
  path?: string | null;
  vault_id?: string | null;
  is_dream?: boolean;
  dream_page_id?: string | null;
}

const rows: Row[] = [];
/** The tab listing comes back with no rows at all, as for a group whose rows the query misses. */
let emptyGroup = false;
const crdt = new Map<string, Uint8Array>();

/** What the vault's published documents answer, when they fail. */
let linksFail: Error | null = null;

/** Just enough of the query builder for getPublishedDoc and the tab listing. */
function query(table: Row[]) {
  let found = [...table];
  let pendingPatch: Partial<Row> | null = null;
  const q = {
    select: () => q,
    update: (patch: Partial<Row>) => {
      pendingPatch = patch;
      return q;
    },
    eq: (col: keyof Row, value: string) => {
      found = found.filter((r) => r[col] === value);
      if (pendingPatch) for (const r of found) Object.assign(r, pendingPatch);
      return pendingPatch ? Object.assign(Promise.resolve({ data: null, error: null }), q) : q;
    },
    not: (col: keyof Row) => {
      found = found.filter((r) => r[col] !== null);
      return q;
    },
    is: () => q,
    in: (col: keyof Row, values: string[]) => {
      found = found.filter((r) => values.includes(r[col] as string));
      return q;
    },
    order: (by?: string) => by === "id" ? Promise.resolve({ data: found, error: linksFail }) : Promise.resolve({ data: emptyGroup ? null : found.sort((a, b) => a.position - b.position), error: null }),
    maybeSingle: () => Promise.resolve({ data: found[0] ?? null, error: null }),
  };
  return q;
}

vi.mock("../src/server/properties", () => ({ indexDocProperties: async () => true }));
vi.mock("@markbase/server/supabase", () => ({
  supabase: { schema: () => ({ from: () => query(rows) }) },
}));
vi.mock("../src/server/crdt-store", () => ({
  loadCrdtSnapshot: async (id: string) => (crdt.has(id) ? { state: crdt.get(id)!, version: 1 } : null),
  // The store as the publish path uses it: the saved state becomes the document's.
  saveCrdtSnapshot: async (id: string, incoming: Uint8Array) => {
    crdt.set(id, incoming);
    return { changed: true, state: incoming, version: 2 };
  },
  broadcastCrdt: async () => {},
}));
// The searchable mirror is not what these tests are about.
vi.mock("../src/server/documents", async (original) => ({
  ...(await original<typeof import("../src/server/documents")>()),
  mirrorDocContent: async () => {},
  getDocument: async (id: string) => rows.find((r) => r.id === id) ?? null,
}));

function row(over: Partial<Row>): Row {
  return {
    id: "d1",
    title: "Launch Post",
    content: "# Launch Post\n",
    position: 0,
    tab_group_id: "g1",
    public_slug: "launch-post-d1",
    published_at: "2026-11-12T00:00:00Z",
    updated_at: "2026-11-12T00:00:00Z",
    owner_id: "u1",
    ...over,
  };
}

function crdtOf(markdown: string): Uint8Array {
  const doc = createDoc("");
  setMarkdown(doc, markdown, "editor");
  return snapshot(doc);
}

beforeEach(() => {
  rows.length = 0;
  crdt.clear();
  emptyGroup = false;
});

describe("publishedLinks", () => {
  it("leads to the vault's published pages only, and asks only when a tab has links", async () => {
    const { publishedLinks } = await import("../src/server/publish");
    rows.push(
      row({ id: "d2", title: "Pricing and billing", path: "dream/pricing.md", vault_id: "v1", public_slug: "pricing-d2" }),
      row({ id: "d3", title: "Secret", path: "dream/secret.md", vault_id: "v1", public_slug: "secret-d3", published_at: null }),
      row({ id: "d4", title: "Elsewhere", path: "elsewhere.md", vault_id: "v2" }),
    );
    const to = await publishedLinks({ content: "[[pricing]]", vaultId: "v1" });
    expect(["pricing", "secret", "elsewhere"].map(to)).toEqual([{ title: "Pricing and billing", href: "/p/pricing-d2" }, null, null]);
    linksFail = new Error("down");
    expect((await publishedLinks({ content: "no links", vaultId: "v1" }))("pricing")).toBeNull();
    expect((await publishedLinks({ content: "[[pricing]]", vaultId: null }))("pricing")).toBeNull();
    await expect(publishedLinks({ content: "[[pricing]]", vaultId: "v1" })).rejects.toThrow("down");
    linksFail = null;
  });
});

describe("getPublishedTabs", () => {
  it("publishes what was written in the editor, not the row's stale content", async () => {
    const { getPublishedTabs } = await import("../src/server/publish");
    rows.push(row({}));
    crdt.set("d1", crdtOf("# Launch Post\n\nToday we are opening Markbase.\n"));

    const data = await getPublishedTabs("launch-post-d1");
    expect(data?.tabs).toHaveLength(1);
    expect(data?.tabs[0].content).toContain("Today we are opening Markbase.");
  });

  it("falls back to the row for a document that has no CRDT yet", async () => {
    const { getPublishedTabs } = await import("../src/server/publish");
    rows.push(row({ content: "# Launch Post\n\nWritten through the API.\n" }));

    const data = await getPublishedTabs("launch-post-d1");
    expect(data?.tabs[0].content).toContain("Written through the API.");
  });

  it("reads every tab of the group from its own CRDT, in order", async () => {
    const { getPublishedTabs } = await import("../src/server/publish");
    rows.push(row({}), row({ id: "d2", title: "FAQ", content: "", position: 1, public_slug: null, published_at: null }));
    crdt.set("d1", crdtOf("first tab\n"));
    crdt.set("d2", crdtOf("second tab\n"));

    const data = await getPublishedTabs("launch-post-d1");
    expect(data?.tabs.map((t) => t.content.trim())).toEqual(["first tab", "second tab"]);
  });

  it("says where each tab sits, so its images resolve against its own folder", async () => {
    const { getPublishedTabs } = await import("../src/server/publish");
    rows.push(row({ path: "notes/post.md", vault_id: "v1" }), row({ id: "d2", position: 1, public_slug: null, published_at: null }));

    const data = await getPublishedTabs("launch-post-d1");
    expect(data?.tabs.map((t) => [t.path, t.vaultId])).toEqual([["notes/post.md", "v1"], [null, null]]);
  });

  it("falls back to the published document alone when its group lists no tabs", async () => {
    const { getPublishedTabs } = await import("../src/server/publish");
    rows.push(row({ content: "# Alone\n", path: "alone.md", vault_id: "v1" }));
    emptyGroup = true;

    const data = await getPublishedTabs("launch-post-d1");
    expect(data?.tabs).toEqual([{ id: "d1", title: "Launch Post", content: expect.stringContaining("Alone"), path: "alone.md", vaultId: "v1" }]);
  });

  it("is null for a slug that is not published", async () => {
    const { getPublishedTabs } = await import("../src/server/publish");
    rows.push(row({ published_at: null }));
    expect(await getPublishedTabs("launch-post-d1")).toBeNull();
  });
});

describe("a page the dream wrote", () => {
  const PLAN = "3f0c1111-2222-4333-8444-555566667777";
  const PRICES = "3f0c1111-2222-4333-8444-555566668888";
  const TEXT = `It costs $5. [Secret plan](${PLAN}): "Sam wanted $9" [Prices](${PRICES}): "It costs $5."\n\nSee also: [[hidden]], [[prices]]`;
  const page = (over: Partial<Row> = {}) => row({ id: "page", title: "Pricing", path: "Dream/pricing.md", vault_id: "v1", is_dream: true, dream_page_id: "p1", public_slug: null, published_at: null, content: TEXT, ...over });
  const plan = (over: Partial<Row> = {}) => row({ id: PLAN, title: "Secret plan", path: "Knowledge/plan.md", vault_id: "v1", tab_group_id: "g2", public_slug: null, published_at: null, ...over });

  it("quotes and names nothing that is not published, and says what it draws on", async () => {
    const { getPublishedTabs, publishDocument, publishedTabText, unpublishedSources } = await import("../src/server/publish");
    const { getDocument } = await import("../src/server/documents");
    rows.push(page(), plan(), row({ id: PRICES, title: "Prices", path: "Knowledge/prices.md", vault_id: "v1", tab_group_id: "g3", public_slug: "prices-1" }));
    const sources = async (id: string) => unpublishedSources((await getDocument(id))!);
    expect(await sources("page")).toEqual([expect.objectContaining({ id: PLAN, title: "Secret plan" })]);
    expect(await sources(PLAN)).toEqual([]);

    const { slug } = await publishDocument("page", OWNER);
    const shown = (await getPublishedTabs(slug))!.tabs[0].content;
    expect(shown.trim()).toBe("It costs $5. [Prices](/p/prices-1)\n\nSee also: [[prices]]");
    expect((await publishedTabText("page"))?.markdown).toBe(shown);

    // Once its source is published too, there is nothing to say.
    Object.assign(rows.find((r) => r.id === PLAN)!, { public_slug: "plan-1", published_at: "2026-12-29T00:00:00Z" });
    expect(await sources("page")).toEqual([]);
  });

  it("is not published when it is the owner's list of what needs them", async () => {
    const { publishDocument, NotForReaders } = await import("../src/server/publish");
    const { indexPageId } = await import("../src/server/dream-index");
    rows.push(page({ dream_page_id: indexPageId("v1") }));
    await expect(publishDocument("page", OWNER)).rejects.toThrow(NotForReaders);
    expect(rows[0].published_at).toBeNull();
  });
});

describe("publishedTabText", () => {
  it("is the text a published page shows for the document itself", async () => {
    const { publishedTabText } = await import("../src/server/publish");
    rows.push(row({ path: "post.md", vault_id: "v1" }));
    crdt.set("d1", crdtOf("![a](assets/a.png)\n"));
    expect(await publishedTabText("d1")).toEqual({ markdown: expect.stringContaining("assets/a.png"), path: "post.md", vaultId: "v1", ownerId: expect.any(String), shown: null });
  });

  it("is the text of a tab whose sibling is the published one", async () => {
    const { publishedTabText } = await import("../src/server/publish");
    rows.push(row({}), row({ id: "d2", title: "FAQ", content: "![b](b.png)\n", position: 1, public_slug: null, published_at: null, vault_id: "v1" }));
    expect((await publishedTabText("d2"))?.markdown).toContain("b.png");
  });

  it("is null when nothing in the group is published, or there is no such document", async () => {
    const { publishedTabText } = await import("../src/server/publish");
    rows.push(row({ published_at: null }));
    expect(await publishedTabText("d1")).toBeNull();
    expect(await publishedTabText("nope")).toBeNull();
  });

  it("is null for a tab the published page does not list", async () => {
    const { publishedTabText } = await import("../src/server/publish");
    rows.push(row({}));
    emptyGroup = true;
    rows.push(row({ id: "d3", public_slug: null, published_at: null }));
    expect(await publishedTabText("d3")).toBeNull();
  });
});

/** Who publishes: the owner, as the route gates it. */
const OWNER: Actor = { kind: "user", userId: "owner_1", name: "Jessie" };

describe("publishing pins a version", () => {
  it("publishes what the publisher typed, and not what a teammate did", async () => {
    const { getPublishedTabs, publishDocument } = await import("../src/server/publish");
    const { restore } = await import("@markbase/shared/docs/sync");
    const { listVersions, noteTypist } = await import("@markbase/shared/docs");
    for (const [name, shown] of [[OWNER.name, "# Launch Post\n\nTyped just now.\n"], ["Sam", "# Launch Post\n"]]) {
      crdt.clear();
      rows.splice(0, rows.length, row({ published_at: null, public_slug: null }));
      crdt.set("d1", crdtOf("# Launch Post\n"));
      const { slug } = await publishDocument("d1", OWNER);
      const live = restore(crdt.get("d1")!);
      noteTypist(live, name);
      setMarkdown(live, "# Launch Post\n\nTyped just now.\n", "editor");
      crdt.set("d1", snapshot(live));
      await publishDocument("d1", OWNER);
      expect((await getPublishedTabs(slug))?.tabs[0].content).toBe(shown);
      expect(listVersions(restore(crdt.get("d1")!)).at(-1)).toMatchObject({ author: name, label: "Published" });
    }
  });

  it("publishes the accepted text and keeps showing it after more edits", async () => {
    const { getPublishedTabs, publishDocument, publishVersions } = await import("../src/server/publish");
    rows.push(row({ published_at: null, public_slug: null }));
    crdt.set("d1", crdtOf("# Launch Post\n\nReady to ship.\n"));

    const { slug, version } = await publishDocument("d1", OWNER);
    expect(version).toBe(0);

    // The author keeps writing; the public page does not move.
    const { restore, snapshot: snap } = await import("@markbase/shared/docs/sync");
    const live = restore(crdt.get("d1")!);
    setMarkdown(live, "# Launch Post\n\nReady to ship. And a half-finished thought\n", "editor");
    crdt.set("d1", snap(live));

    const data = await getPublishedTabs(slug);
    expect(data?.tabs[0].content).toBe("# Launch Post\n\nReady to ship.\n");
    const state = await publishVersions("d1", null);
    expect(state).toMatchObject({ version: 0, behind: true });
    expect(state.versions).toHaveLength(1);

    // Publishing again takes a new version, but the page shows the accepted
    // text: the edit is a revision nobody accepted yet (track changes).
    const again = await publishDocument("d1", OWNER);
    expect(again.version).toBe(1);
    expect((await getPublishedTabs(slug))?.tabs[0].content).toBe("# Launch Post\n\nReady to ship.\n");
    expect(await publishVersions("d1", null)).toMatchObject({ version: 1, behind: true });

    // Accepted, it is published the next time.
    const { acceptRevisions } = await import("@markbase/shared/docs");
    const reviewed = restore(crdt.get("d1")!);
    acceptRevisions(reviewed, "all", null);
    crdt.set("d1", snap(reviewed));
    expect((await publishDocument("d1", OWNER)).version).toBe(1);
    expect((await getPublishedTabs(slug))?.tabs[0].content).toContain("half-finished thought");
    expect(await publishVersions("d1", null)).toMatchObject({ version: 1, behind: false });

    // And an older version can be chosen back.
    await publishDocument("d1", OWNER, 0);
    expect((await getPublishedTabs(slug))?.tabs[0].content).toBe("# Launch Post\n\nReady to ship.\n");
    await expect(publishDocument("d1", OWNER, 7)).rejects.toThrow();
  });
});
