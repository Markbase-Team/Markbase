import { describe, expect, it, vi } from "vitest";
import { DIRECT_UPLOAD_BYTES, MAX_ASSET_BYTES, saveDocFile, uploadAssetFile } from "../../src/docs";

// The host in front of the API refuses a body over 4.5 MB before our code runs,
// so a screen recording used to vanish. A big file goes straight to storage.

const ASSET = { path: "assets/clip.mp4", url: "https://s/clip" };
const answer = (body: object, status = 201) => new Response(JSON.stringify(body), { status });
const STARTED = { upload_id: "up1", url: "https://storage/put?token=t" };

const file = (size: number, type = "video/mp4") => ({
  vaultId: "v1",
  name: "clip.mp4",
  data: new Blob([new Uint8Array(size)], { type }),
});

function ports(...answers: Response[]) {
  const api = vi.fn(async (_path: string, _init: RequestInit) => answers.shift()!);
  const storage = vi.fn(async (_url: string, _init: RequestInit) => new Response("{}"));
  return { api, storage };
}
const sent = (init: RequestInit) => JSON.parse(init.body as string) as Record<string, unknown>;

describe("uploadAssetFile", () => {
  it("sends a small file through the API in one request", async () => {
    const p = ports(answer({ asset: ASSET }));
    expect(await uploadAssetFile(p, { ...file(DIRECT_UPLOAD_BYTES), path: "img/clip.mp4" })).toEqual({ ok: true, asset: ASSET });
    expect(p.api).toHaveBeenCalledTimes(1);
    expect(p.api.mock.calls[0][0]).toBe("/api/v1/assets");
    const form = p.api.mock.calls[0][1].body as FormData;
    expect([form.get("vault_id"), form.get("path"), (form.get("file") as File).name]).toEqual(["v1", "img/clip.mp4", "clip.mp4"]);
    expect(p.storage).not.toHaveBeenCalled();
  });

  it("leaves the path to the server when the file has none", async () => {
    const p = ports(answer({}));
    expect(await uploadAssetFile(p, file(1))).toEqual({ ok: true, asset: null });
    expect((p.api.mock.calls[0][1].body as FormData).has("path")).toBe(false);
  });

  it("sends a bigger file straight to storage, then has it filed", async () => {
    const p = ports(answer(STARTED), answer({ asset: ASSET }));
    const big = file(DIRECT_UPLOAD_BYTES + 1);
    expect(await uploadAssetFile(p, big)).toEqual({ ok: true, asset: ASSET });
    expect(p.api.mock.calls.map((c) => c[0])).toEqual(["/api/v1/assets/uploads", "/api/v1/assets/uploads/finish"]);
    expect(p.storage).toHaveBeenCalledWith(STARTED.url, {
      method: "PUT",
      headers: { "content-type": "video/mp4" },
      body: big.data,
    });
    expect(sent(p.api.mock.calls[1][1])).toEqual({
      vault_id: "v1",
      upload_id: "up1",
      name: "clip.mp4",
      content_type: "video/mp4",
    });
  });

  it("names a type for a big file that has none", async () => {
    const p = ports(answer(STARTED), answer({ asset: ASSET }));
    await uploadAssetFile(p, file(DIRECT_UPLOAD_BYTES + 1, ""));
    expect(sent(p.api.mock.calls[1][1]).content_type).toBe("application/octet-stream");
  });

  it("refuses a file over the limit with its size, before sending anything", async () => {
    const p = ports();
    expect(await uploadAssetFile(p, file(MAX_ASSET_BYTES + 1))).toEqual({
      ok: false,
      reason: "clip.mp4 is 26 MB. The limit is 25 MB.",
    });
    expect(p.api).not.toHaveBeenCalled();
  });

  it("says so when any step is refused", async () => {
    const no = { ok: false, reason: "Couldn't upload clip.mp4. Try again." };
    const big = file(DIRECT_UPLOAD_BYTES + 1);
    expect(await uploadAssetFile(ports(answer({}, 413)), file(1))).toEqual(no);
    expect(await uploadAssetFile(ports(answer({}, 500)), big)).toEqual(no);
    expect(await uploadAssetFile(ports(answer(STARTED), answer({}, 500)), big)).toEqual(no);
    const p = ports(answer(STARTED));
    p.storage.mockResolvedValueOnce(new Response("{}", { status: 400 }));
    expect(await uploadAssetFile(p, big)).toEqual(no);
    expect(p.api).toHaveBeenCalledTimes(1);
  });
});

describe("saveDocFile", () => {
  const change = (size: number) => ({ docId: "d1", name: "Plan.docx", data: new Blob([new Uint8Array(size)]), base: "old", text: "words" });
  const form = (init: RequestInit) => {
    const words: Record<string, string> = {};
    (init.body as FormData).forEach((value, name) => void (typeof value === "string" && (words[name] = value)));
    return words;
  };

  it("says which copy it was made from, and what the file now says", async () => {
    const p = ports(answer({ sha256: "new" }, 200));
    expect(await saveDocFile(p, change(10))).toEqual({ ok: true, sha256: "new" });
    expect(p.api.mock.calls[0][0]).toBe("/api/v1/docs/d1/file");
    expect(form(p.api.mock.calls[0][1])).toEqual({ base: "old", text: "words" });
  });

  it("sends a bigger file straight to storage first", async () => {
    const p = ports(answer(STARTED), answer({ sha256: "new" }, 200));
    expect(await saveDocFile(p, change(DIRECT_UPLOAD_BYTES))).toEqual({ ok: true, sha256: "new" });
    expect(p.api.mock.calls.map((c) => c[0])).toEqual(["/api/v1/docs/d1/file/uploads", "/api/v1/docs/d1/file"]);
    expect(p.storage).toHaveBeenCalledOnce();
    expect(form(p.api.mock.calls[1][1])).toEqual({ base: "old", text: "words", upload_id: "up1" });
  });

  it("tells a newer copy in the vault from any other refusal", async () => {
    expect(await saveDocFile(ports(answer({}, 412)), change(1))).toEqual({ ok: false, newer: true });
    for (const p of [ports(answer({}, 500)), ports(answer({}, 500), answer({}))]) {
      expect(await saveDocFile(p, change(1))).toMatchObject({ ok: false, reason: expect.stringContaining("Plan.docx") });
    }
    const p = ports();
    expect(await saveDocFile(p, { ...change(1), data: { size: MAX_ASSET_BYTES + 1 } as Blob })).toMatchObject({ ok: false });
    expect(p.api).not.toHaveBeenCalled();
  });
});
