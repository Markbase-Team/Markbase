import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CALLER_HEADER, serializeCaller, type Caller } from "@markbase/shared/auth";

// A file too big for one request goes to storage on a one-time URL, and the API
// files it afterwards. Real handlers and data layer over an in-memory bucket.

const bucket = new Map<string, Uint8Array>();
let rows: Record<string, unknown>[] = [];
let fail: Record<string, { message: string } | null> = {};

const storage = {
  createSignedUploadUrl: async (key: string) =>
    fail.sign ? { data: null, error: fail.sign } : { data: { signedUrl: `https://storage/${key}?token=t` }, error: null },
  createSignedUrl: async (key: string) => ({ data: { signedUrl: `https://signed/${key}` }, error: null }),
  download: async (key: string) => {
    const bytes = bucket.get(key);
    return bytes ? { data: new Blob([new Uint8Array(bytes)]), error: null } : { data: null, error: { message: "not found" } };
  },
  move: async (from: string, to: string) => {
    if (fail.move) return { error: fail.move };
    if (bucket.has(to)) return { error: { message: "The resource already exists" } };
    bucket.set(to, bucket.get(from)!);
    bucket.delete(from);
    return { error: null };
  },
  remove: async (keys: string[]) => {
    for (const k of keys) bucket.delete(k);
    return { error: null };
  },
  upload: async (key: string, bytes: Uint8Array) => {
    bucket.set(key, bytes);
    return { error: null };
  },
};
const assetsTable = {
  select: () => ({ eq: () => ({ order: async () => ({ data: rows, error: null }) }) }),
  upsert: (row: Record<string, unknown>) => ({
    select: () => ({
      single: async () => {
        if (fail.row) return { data: null, error: fail.row };
        rows.push(row);
        return { data: row, error: null };
      },
    }),
  }),
};
vi.mock("@markbase/server/supabase", () => ({
  supabase: { schema: () => ({ from: () => assetsTable }), storage: { from: () => storage } },
}));
vi.mock("../src/server/vaults", () => ({ mayPlace: async () => true, isInVault: async (id: string, user: string) => id === "v1" && user === "u1", roleInVault: async (v: { owner_id: string }, userId: string) => (v.owner_id === userId ? "owner" : null), listTeamVaultsOfOthers: async () => [], userOwnsVault: async (id: string, user: string) => id === "v1" && user === "u1" }));

const { startAssetUploadEndpoint, finishAssetUploadEndpoint, uploadAssetEndpoint } = await import("../src/handlers/assets");

const OWNER: Caller = { via: "session", ownerId: "u1", email: "o@example.com" };
const request = (body: BodyInit, caller = OWNER) =>
  new Request("https://markbase.so/api/v1/assets", { method: "POST", headers: { [CALLER_HEADER]: serializeCaller(caller) }, body });
const post = (e: { handle: typeof startAssetUploadEndpoint.handle }, body: unknown, caller = OWNER) =>
  e.handle(request(typeof body === "string" ? body : JSON.stringify(body), caller), {});

const BYTES = new TextEncoder().encode("a long recording");
const SHA = createHash("sha256").update(BYTES).digest("hex");

/** Start an upload and send the bytes, as the browser would. */
async function sentUpload(): Promise<string> {
  const { upload_id, url } = (await (await post(startAssetUploadEndpoint, { vault_id: "v1" })).json()) as { upload_id: string; url: string };
  bucket.set(new URL(url).pathname.slice(1), BYTES);
  return upload_id;
}

beforeEach(() => {
  bucket.clear();
  rows = [];
  fail = {};
});

describe("a large upload", () => {
  it("is moved to its content address and filed under assets/", async () => {
    const upload_id = await sentUpload();
    const res = await post(finishAssetUploadEndpoint, { vault_id: "v1", upload_id, name: "clip.mp4", content_type: "video/mp4" });
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({
      asset: { path: "assets/clip.mp4", sha256: SHA, size_bytes: BYTES.length, content_type: "video/mp4", url: `https://signed/v1/${SHA}` },
    });
    expect([...bucket.keys()]).toEqual([`v1/${SHA}`]);
    expect(rows).toMatchObject([{ vault_id: "v1", owner_id: "u1" }]);
  });

  it("keeps the path a synced file already has", async () => {
    const upload_id = await sentUpload();
    const res = await post(finishAssetUploadEndpoint, { vault_id: "v1", upload_id, name: "clip.mp4", path: "video/clip.mp4" });
    expect((await res.json()).asset).toMatchObject({ path: "video/clip.mp4", content_type: null });
  });

  it("drops the copy when the vault already holds the same bytes", async () => {
    bucket.set(`v1/${SHA}`, BYTES);
    const upload_id = await sentUpload();
    expect((await post(finishAssetUploadEndpoint, { vault_id: "v1", upload_id, name: "clip.mp4" })).status).toBe(201);
    expect([...bucket.keys()]).toEqual([`v1/${SHA}`]);
  });

  it("is a 404 when nothing was sent", async () => {
    const res = await post(finishAssetUploadEndpoint, { vault_id: "v1", upload_id: crypto.randomUUID(), name: "clip.mp4" });
    expect(res.status).toBe(404);
    expect(rows).toEqual([]);
  });

  it("files nothing when storage or the table fails", async () => {
    fail = { sign: { message: "down" } };
    await expect(post(startAssetUploadEndpoint, { vault_id: "v1" })).rejects.toMatchObject({ message: "down" });
    fail = {};
    const upload_id = await sentUpload();
    fail = { move: { message: "down" } };
    await expect(post(finishAssetUploadEndpoint, { vault_id: "v1", upload_id, name: "clip.mp4" })).rejects.toMatchObject({ message: "down" });
    fail = { row: { message: "down" } };
    await expect(post(finishAssetUploadEndpoint, { vault_id: "v1", upload_id, name: "clip.mp4" })).rejects.toMatchObject({ message: "down" });
    expect(rows).toEqual([]);
  });

  it("is only for the vault's owner", async () => {
    const other: Caller = { via: "session", ownerId: "u2", email: "x@example.com" };
    expect((await post(startAssetUploadEndpoint, { vault_id: "v1" }, other)).status).toBe(404);
    const upload_id = await sentUpload();
    expect((await post(finishAssetUploadEndpoint, { vault_id: "v1", upload_id, name: "clip.mp4" }, other)).status).toBe(404);
  });

  it("refuses a request that is missing something, or an id we never handed out", async () => {
    const id = crypto.randomUUID();
    expect((await post(startAssetUploadEndpoint, "not json")).status).toBe(400);
    expect((await post(startAssetUploadEndpoint, { vault_id: "" })).status).toBe(400);
    for (const body of [
      "[]",
      { vault_id: "", upload_id: id, name: "a" },
      { vault_id: "v1", name: "a" },
      { vault_id: "v1", upload_id: "../v2/x", name: "a" },
      { vault_id: "v1", upload_id: id },
      { vault_id: "v1", upload_id: id, name: "" },
    ]) {
      expect((await post(finishAssetUploadEndpoint, body)).status).toBe(400);
    }
  });
});

describe("a small upload", () => {
  it("is still filed in one request, on a free name", async () => {
    rows = [{ path: "assets/d.png" }];
    const form = new FormData();
    form.set("vault_id", "v1");
    form.set("file", new File([BYTES], "d.png", { type: "image/png" }));
    const res = await uploadAssetEndpoint.handle(request(form), {});
    expect((await res.json()).asset).toMatchObject({ path: "assets/d-1.png", sha256: SHA });
  });
});
