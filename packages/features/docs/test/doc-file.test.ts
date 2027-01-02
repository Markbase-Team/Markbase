import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CALLER_HEADER, serializeCaller, type Caller } from "@markbase/shared/auth";
import { fileDocument } from "@markbase/shared/docs";
import { createDoc, getMarkdown } from "@markbase/shared/docs/crdt";
import type * as Y from "yjs";

// Saving a Word document that was changed in its editor: who may, which copy it
// goes over, and that the text beside the file follows it.

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
type Row = Record<string, unknown> & { id: string; sha256: string };
let rows: Row[] = [];
const bucket = new Map<string, Uint8Array>();
const storage = {
  upload: async (key: string, bytes: Uint8Array) => (bucket.set(key, bytes), { error: null }),
  createSignedUploadUrl: async (key: string) => ({ data: { signedUrl: `https://storage/${key}` }, error: null }),
  download: async (key: string) => (bucket.has(key) ? { data: new Blob([new Uint8Array(bucket.get(key)!)]), error: null } : { data: null, error: { message: "not found" } }),
  move: async (from: string, to: string) => (bucket.set(to, bucket.get(from)!), bucket.delete(from), { error: null }),
};
const table = {
  select: () => ({ eq: () => ({ order: async () => ({ data: structuredClone(rows), error: null }) }) }),
  update: (values: Partial<Row>) => ({
    eq: (_: string, id: string) => ({
      eq: (_: string, base: string) => ({
        select: () => ({
          maybeSingle: async () => {
            const row = rows.find((r) => r.id === id && r.sha256 === base);
            return { data: row ? Object.assign(row, values) : null, error: null };
          },
        }),
      }),
    }),
  }),
};
vi.mock("@markbase/server/supabase", () => ({ supabase: { schema: () => ({ from: () => table }), storage: { from: () => storage } } }));

const getMember = vi.fn();
let text: Y.Doc;
let content = "";
vi.mock("../src/server/documents", async (original) => ({
  ...(await original<object>()),
  getDocument: async () => ({ id: "d1", owner_id: "olga", vault_id: "v1", path: "Plan.docx.md", title: "Plan.docx", content, shown_images: null }),
}));
vi.mock("../src/server/links", async (original) => ({ ...(await original<object>()), getLinkByToken: async () => null }));
vi.mock("../src/server/members", async (original) => ({ ...(await original<object>()), getDocAccess: (_: string, user: string) => getMember(user) }));
vi.mock("../src/server/vaults", async (original) => ({ ...(await original<object>()), getVault: async () => ({ id: "v1", owner_id: "olga", kind: "personal" }) }));
vi.mock("../src/server/doc-crdt", async (original) => ({
  ...(await original<object>()),
  editDocCrdt: async (_id: string, _seed: string, _by: object, fn: (doc: Y.Doc) => unknown) => fn(text),
}));

const { saveFileEndpoint, startFileSaveEndpoint } = await import("../src/handlers/doc-file");

const person = (ownerId: string): Caller => ({ via: "session", ownerId, email: `${ownerId}@example.com` });
const post = (body: BodyInit, who: string) =>
  new Request("https://markbase.so/api/v1/docs/d1/file", { method: "POST", headers: { [CALLER_HEADER]: serializeCaller(person(who)) }, body });
function save(given: Record<string, string>, who = "olga", file: string | null = "second") {
  const form = new FormData();
  for (const [name, value] of Object.entries({ base: sha("first"), text: "Second words", ...given })) form.set(name, value);
  if (file !== null) form.set("file", new File([file], "Plan.docx"));
  return saveFileEndpoint.handle(post(form, who), { id: "d1" });
}

beforeEach(() => {
  content = fileDocument("docx", "assets/Plan.docx", "First words");
  text = createDoc(content);
  rows = [{ id: "a1", vault_id: "v1", owner_id: "olga", path: "assets/Plan.docx", sha256: sha("first"), size_bytes: 5, stored_in: null }];
  bucket.clear();
  getMember.mockReset().mockImplementation(async (user: string) => (user === "ed" ? { capability: "editor", team: false } : user === "vi" ? { capability: "viewer", team: false } : null));
});

describe("saving a changed file", () => {
  it("gives the file its new bytes, and the document the words now in it", async () => {
    const res = await save({});
    expect([res.status, await res.json()]).toMatchObject([200, { sha256: sha("second") }]);
    expect(rows[0]).toMatchObject({ sha256: sha("second"), size_bytes: 6, path: "assets/Plan.docx" });
    expect(bucket.has(`v1/${sha("second")}`)).toBe(true);
    expect(getMarkdown(text)).toBe(fileDocument("docx", "assets/Plan.docx", "Second words"));
  });

  it("leaves a copy that someone saved in between", async () => {
    rows[0].sha256 = sha("theirs");
    expect((await save({})).status).toBe(412);
    expect(rows[0].sha256).toBe(sha("theirs"));
    expect(getMarkdown(text)).toContain("First words");
  });

  it("is for whoever may edit the document, and nobody else", async () => {
    expect((await save({}, "ed")).status).toBe(200);
    expect((await save({ base: sha("second") }, "vi", "third")).status).toBe(403);
    expect((await save({ base: sha("second") }, "someone", "third")).status).toBe(404);
    expect(rows[0].sha256).toBe(sha("second"));
  });

  it("does not reach a file that is another person's, or that is not a Word document or a deck", async () => {
    rows[0].owner_id = "tim";
    expect((await save({})).status).toBe(404);
    for (const other of [fileDocument("pdf", "assets/Plan.pdf", "words"), "# Notes\n"]) {
      content = other;
      expect((await save({})).status).toBe(422);
    }
    expect(rows[0].sha256).toBe(sha("first"));
  });

  it("takes one sent straight to storage", async () => {
    const started = await startFileSaveEndpoint.handle(post(JSON.stringify({ size: 6 }), "ed"), { id: "d1" });
    const { upload_id, url } = (await started.json()) as { upload_id: string; url: string };
    expect((await save({ upload_id }, "ed", null)).status).toBe(404);
    bucket.set(new URL(url).pathname.slice(1), new TextEncoder().encode("second"));
    expect(await (await save({ upload_id }, "ed", null)).json()).toMatchObject({ sha256: sha("second") });
    expect([...bucket.keys()]).toEqual([`v1/${sha("second")}`]);
  });

  it("refuses a request that is missing something", async () => {
    expect((await save({}, "olga", null)).status).toBe(400);
    expect((await save({ upload_id: "../v2/x" }, "olga", null)).status).toBe(400);
    expect((await saveFileEndpoint.handle(post("not a form", "olga"), { id: "d1" })).status).toBe(400);
  });
});
