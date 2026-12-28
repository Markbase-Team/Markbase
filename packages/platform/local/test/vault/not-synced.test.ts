import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { documentsRefusal, fileSizeRefusal, storageRefusal } from "@markbase/shared/limits";
import { NotSyncedFiles, notSyncedSummary } from "../../src/vault/not-synced";
import { makeAdopt } from "../../src/vault/vault-sync-run";

const files = (n: number) => Array.from({ length: n }, (_, i) => ({ path: `${i}.md`, limit: "documents" as const, reason: "Full.", since: "" }));

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("NotSyncedFiles", () => {
  it("says once what many refusals change, and nothing when none does", () => {
    const changed = vi.fn();
    const list = new NotSyncedFiles([], changed);
    for (let i = 0; i < 300; i++) list.refused(`${i}.md`, documentsRefusal(200));
    vi.advanceTimersByTime(500);
    expect(changed).toHaveBeenCalledOnce();
    expect(changed.mock.calls[0][1]).toHaveLength(300);
    list.refused("1.md", documentsRefusal(200));
    list.settled("never listed.md");
    vi.advanceTimersByTime(500);
    expect(changed).toHaveBeenCalledOnce();
  });

  it("holds a file back for ten minutes, or until it changes", () => {
    const list = new NotSyncedFiles([], () => {});
    expect(list.waiting("a.png")).toBe(false);
    list.refused("a.png", storageRefusal(0));
    vi.advanceTimersByTime(9 * 60_000);
    expect(list.waiting("a.png")).toBe(true);
    vi.advanceTimersByTime(60_000);
    expect(list.waiting("a.png")).toBe(false);
    list.refused("a.png", fileSizeRefusal({ name: "a.png", bytes: 1 }));
    list.edited("a.png");
    expect(list.waiting("a.png")).toBe(false);
    expect([list.refusedFor("storage"), list.refusedFor("file_size")]).toEqual([[], ["a.png"]]);
  });

  it("says nothing after it is stopped", () => {
    const changed = vi.fn();
    const list = new NotSyncedFiles([], changed);
    list.refused("a.md", documentsRefusal(200));
    list.stop();
    list.refused("b.md", documentsRefusal(200));
    vi.advanceTimersByTime(5_000);
    expect(changed).not.toHaveBeenCalled();
  });
});

describe("notSyncedSummary", () => {
  it("names one file, and counts more", () => {
    expect(notSyncedSummary(files(1))).toBe("0.md is only on this computer. Full.");
    expect(notSyncedSummary(files(1_200))).toBe("1,200 files are only on this computer. Full.");
  });
});

describe("makeAdopt", () => {
  const adopt = () => makeAdopt("https://markbase.example", "jsk_test", () => {}, "v1")("a.md", "# A\n");

  it("throws the limit a file met", async () => {
    vi.stubGlobal("fetch", async () => Response.json(documentsRefusal(200), { status: 409 }));
    await expect(adopt()).rejects.toMatchObject({ name: "LimitReached", refusal: documentsRefusal(200) });
  });

  it("waits as long as it is told when there were too many requests, then sends the file", async () => {
    const answers = [new Response("{}", { status: 429, headers: { "retry-after": "20" } }), Response.json({ doc: { id: "d1" } }, { status: 201 })];
    const fetch = vi.fn(async () => answers.shift());
    vi.stubGlobal("fetch", fetch);
    const made = adopt();
    await vi.advanceTimersByTimeAsync(19_000);
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await made).toBe("d1");
  });

  it("answers null for any other refusal", async () => {
    vi.stubGlobal("fetch", async () => new Response("oops", { status: 500 }));
    expect(await adopt()).toBeNull();
  });
});
