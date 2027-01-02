import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CALLER_HEADER, serializeCaller } from "@markbase/shared/auth";
import { createDoc, getMarkdown, setMarkdown } from "@markbase/shared/docs";
import { FREE_LIMITS, LimitReached } from "@markbase/shared/limits";

// What an account may hold, asked before each thing is added.

let held: { owner_id: string; documents: number; bytes: number } | null;
let down = false;
let lifted: string[] = [];
const asked = vi.fn();
vi.mock("@markbase/server/supabase", () => ({
  supabase: {
    schema: () => ({
      rpc: async (name: string, a: object) => {
        asked(name, a);
        return down ? { data: null, error: { message: "no database" } } : { data: held ? [held] : [], error: null };
      },
    }),
    from: () => ({ select: () => ({ returns: async () => ({ data: [{ name: "higher-limits", enabled: false, user_ids: lifted }], error: null }) }) }),
  },
}));

const createDocument = vi.fn(async (d: { title?: string; content: string }) => ({ id: "d1", title: d.title ?? "Untitled", content: d.content, owner_id: "u1", vault_id: "a0000000-0000-4000-8000-000000000001", path: null }));
const reviveForFile = vi.fn(async (): Promise<object | null> => null);
vi.mock("../src/server/documents", async (original) => ({
  ...(await original<typeof import("../src/server/documents")>()),
  createDocument: (d: { content: string }) => createDocument(d),
}));
vi.mock("../src/server/revive-doc", () => ({ reviveForFile: () => reviveForFile() }));
vi.mock("../src/server/vaults", async (original) => ({
  ...(await original<typeof import("../src/server/vaults")>()),
  isInVault: async () => true,
}));
vi.mock("../src/server/owner-name", () => ({ ownerDisplayName: async () => "Ada", forgetOwnerName: () => {} }));

const { roomForDocument, roomForFile, withinDocumentSize } = await import("../src/server/free-limits");
const { createDocEndpoint } = await import("../src/handlers/documents");

const HOSTED = new Headers({ host: "markbase.so" });
const MB = 1024 * 1024;
const limitOf = async (made: Promise<unknown>) => made.then(() => "fits", (e) => (e instanceof LimitReached ? e.refusal.limit : Promise.reject(e)));
const create = (body: object) =>
  createDocEndpoint.handle(
    new Request("https://markbase.so/api/v1/docs", {
      method: "POST",
      headers: { host: "markbase.so", [CALLER_HEADER]: serializeCaller({ via: "session", ownerId: "u1", email: null }) },
      body: JSON.stringify({ vault_id: "a0000000-0000-4000-8000-000000000001", ...body }),
    }),
    {}
  );

beforeEach(() => {
  held = { owner_id: "u1", documents: 0, bytes: 0 };
  down = false;
  lifted = [];
  vi.clearAllMocks();
  vi.stubEnv("APP_URL", "https://markbase.so");
});
afterEach(() => vi.unstubAllEnvs());

describe("documents", () => {
  it("says whether one would fit, and makes none, when only asked", async () => {
    expect(await (await create({ title: "Import", check: true })).json()).toEqual({ fits: true });
    held!.documents = FREE_LIMITS.documents;
    expect((await create({ title: "Import", check: true })).status).toBe(409);
    expect(createDocument).not.toHaveBeenCalled();
  });

  it("lets the last one in, and not the next", async () => {
    held!.documents = FREE_LIMITS.documents - 1;
    expect((await create({ title: "Last" })).status).toBe(201);
    held!.documents++;
    const res = await create({ title: "Next" });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "limit", limit: "documents", error: expect.stringContaining("the limit is 200") });
    expect(createDocument).toHaveBeenCalledOnce();
  });

  it("says how much is left in the answer from 80% on", async () => {
    held!.documents = 158;
    expect(await (await create({})).json()).not.toHaveProperty("notice");
    held!.documents = 159;
    expect((await (await create({})).json()).notice).toMatch(/^You have 160 of 200 documents/);
  });

  it("refuses text that is too long, from an agent or a synced file", async () => {
    const res = await create({ content: "x".repeat(FREE_LIMITS.documentCharacters + 1), adopt: true, path: "a.md" });
    expect(res.status).toBe(413);
    expect((await res.json()).limit).toBe("document_size");
    expect((await create({ content: "字".repeat(FREE_LIMITS.documentCharacters - 1) })).status).toBe(201);
  });

  it("lets a file that was a document before come back to a full account", async () => {
    held!.documents = FREE_LIMITS.documents;
    reviveForFile.mockResolvedValueOnce({ doc: { id: "old", owner_id: "u1", vault_id: "a0000000-0000-4000-8000-000000000001", path: "a.md" }, by: "path" });
    expect((await create({ adopt: true, path: "a.md" })).status).toBe(200);
  });

  it("counts for the vault's owner, and tells a teammate so", async () => {
    held = { owner_id: "olga", documents: FREE_LIMITS.documents, bytes: 0 };
    await expect(roomForDocument(HOSTED, "a0000000-0000-4000-8000-000000000001", "tim")).rejects.toThrow(/^This vault's owner has/);
    lifted = ["tim"];
    expect(await limitOf(roomForDocument(HOSTED, "a0000000-0000-4000-8000-000000000001", "tim"))).toBe("documents");
    lifted = ["olga"];
    expect(await roomForDocument(HOSTED, "a0000000-0000-4000-8000-000000000001", "tim")).toBeNull();
  });

  it("stops an account that is far past the limit, unless its limits are lifted", async () => {
    held!.documents = 390;
    await expect(roomForDocument(HOSTED, "a0000000-0000-4000-8000-000000000001", "u1")).rejects.toThrow("You have 390 documents, and the limit is 200.");
    lifted = ["u1"];
    expect(await roomForDocument(HOSTED, "a0000000-0000-4000-8000-000000000001", "u1")).toBeNull();
  });
});

describe("images and files", () => {
  const file = (bytes: number) => ({ name: "clip.mp4", bytes });

  it("holds for one file and for all of them", async () => {
    expect(await limitOf(roomForFile(HOSTED, "a0000000-0000-4000-8000-000000000001", "u1", file(10 * MB)))).toBe("fits");
    expect(await limitOf(roomForFile(HOSTED, "a0000000-0000-4000-8000-000000000001", "u1", file(10 * MB + 1)))).toBe("file_size");
    held!.bytes = 495 * MB;
    expect(await roomForFile(HOSTED, "a0000000-0000-4000-8000-000000000001", "u1", file(5 * MB))).toMatch(/^You have used 500 MB of 500 MB/);
    expect(await limitOf(roomForFile(HOSTED, "a0000000-0000-4000-8000-000000000001", "u1", file(5 * MB + 1)))).toBe("storage");
    // The file it takes the place of goes.
    expect(await limitOf(roomForFile(HOSTED, "a0000000-0000-4000-8000-000000000001", "u1", file(6 * MB), 2 * MB))).toBe("fits");
    lifted = ["u1"];
    expect(await roomForFile(HOSTED, "a0000000-0000-4000-8000-000000000001", "u1", file(20 * MB))).toBeNull();
  });
});

describe("an edit", () => {
  const edit = (from: number, to: number) => {
    const doc = createDoc("a".repeat(from));
    return withinDocumentSize(HOSTED, "u1", (d) => setMarkdown(d, "b".repeat(to)), async (change) => {
      change(doc);
      return getMarkdown(doc).length;
    });
  };
  const MAX = FREE_LIMITS.documentCharacters;

  it("may not take a document past the limit", async () => {
    expect(await limitOf(edit(10, MAX + 1))).toBe("document_size");
    expect(await limitOf(edit(10, MAX - 1))).toBe("fits");
    lifted = ["u1"];
    expect(await edit(10, MAX + 1)).toBeGreaterThan(MAX);
  });

  it("may still change one that is past it already", async () => {
    expect(await limitOf(edit(MAX + 500, MAX + 600))).toBe("fits");
    expect(await limitOf(edit(MAX + 500, MAX + 100))).toBe("fits");
  });
});

describe("nobody is stopped", () => {
  it("on an instance of their own, nor when the database cannot say", async () => {
    held!.documents = 1_000_000;
    vi.stubEnv("APP_URL", "https://notes.example.com");
    expect(await roomForDocument(HOSTED, "a0000000-0000-4000-8000-000000000001", "u1", "x".repeat(200_000))).toBeNull();
    expect(await roomForFile(HOSTED, "a0000000-0000-4000-8000-000000000001", "u1", { name: "a", bytes: 20 * MB })).toBeNull();
    expect(asked).not.toHaveBeenCalled();
    vi.stubEnv("APP_URL", "https://markbase.so");
    down = true;
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await roomForDocument(HOSTED, "a0000000-0000-4000-8000-000000000001", "u1")).toBeNull();
    quiet.mockRestore();
  });
});

// A new way to create a document has to ask for room, or be listed here with why it does not.
it("every caller of createDocument asks for room, but the ones that write for Markbase", () => {
  const src = join(__dirname, "../src");
  const EXEMPT = ["server/dream-files.ts", "server/welcome.ts", "server/turf-war-pages.ts", "server/documents.ts"];
  const asks = /roomForDocument|beforeCreate/;
  const callers = ["server", "handlers"].flatMap((dir) =>
    readdirSync(join(src, dir)).map((f) => `${dir}/${f}`).filter((f) => f.endsWith(".ts") && /\bcreate(Document|Tab)\(/.test(readFileSync(join(src, f), "utf8")))
  );
  expect(callers).toContain("handlers/documents.ts");
  expect(callers.filter((f) => !EXEMPT.includes(f) && !asks.test(readFileSync(join(src, f), "utf8")))).toEqual([]);
});
