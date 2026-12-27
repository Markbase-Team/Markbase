import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import {
  acceptRevisions,
  appendVersion,
  archivedCount,
  ArchivedVersionError,
  createDoc,
  getMarkdown,
  listVersions,
  restore,
  setMarkdown,
  snapshot,
  versionContents,
  versionCount,
  archiveRanges,
  type ArchivedVersion,
  type VersionEntry,
} from "@markbase/shared/docs";
import { bytesToBase64 } from "@markbase/shared/docs/crdt-supabase";
import { fakeSupabase, type FakeCall, type FakeResult } from "./helpers/fake-supabase";

// The server's side of the version archive: what it writes to and reads from
// docs.doc_versions, and the save that moves a document's oldest versions
// there. The table is a map in memory; the CRDT row one value.

const archive = new Map<number, { entry: VersionEntry; changes: number }>();
let crdtRow: { state: string; version: number } | null = null;
let failArchive: string | null = null;
/** The archive read answers no rows at all, not an empty list. */
let nullRows = false;

function opArgs(call: FakeCall, op: string): FakeCall["ops"][number]["args"] {
  return call.ops.find((o) => o.op === op)?.args ?? [];
}

const fake = fakeSupabase({
  doc_versions: (call): FakeResult => {
    if (failArchive) return { data: null, error: { message: failArchive } };
    if (nullRows) return { data: null, error: null };
    const upsert = opArgs(call, "upsert")[0] as { idx: number; entry: VersionEntry; changes: number }[] | undefined;
    if (upsert) {
      for (const r of upsert) if (!archive.has(r.idx)) archive.set(r.idx, { entry: r.entry, changes: r.changes });
      return { data: null, error: null };
    }
    const from = opArgs(call, "gte")[1] as number;
    const below = opArgs(call, "lt")[1] as number;
    const [start, end] = opArgs(call, "range") as [number, number];
    const rows = [...archive.entries()]
      .filter(([i]) => i >= from && i < below)
      .sort(([a], [b]) => a - b)
      .slice(start, end + 1)
      .map(([idx, row]) => ({ idx, ...row }));
    return { data: rows, error: null };
  },
  documents: (): FakeResult => ({ data: { owner_id: "owner_1", shown_images: null, content: "" }, error: null }),
  doc_crdt: (call): FakeResult => {
    const update = opArgs(call, "update")[0] as { state: string; version: number } | undefined;
    const insert = opArgs(call, "insert")[0] as { state: string; version: number } | undefined;
    if (update) {
      crdtRow = { state: update.state, version: update.version };
      return { data: [{ version: update.version }], error: null };
    }
    if (insert) {
      crdtRow = { state: insert.state, version: insert.version };
      return { data: null, error: null };
    }
    return { data: crdtRow ? [crdtRow] : [], error: null };
  },
});

vi.mock("@markbase/server/supabase", () => ({ supabase: fake.supabase }));

const { archiveBeforeSave, archivingOn, readArchive, withVersion, writeArchive } = await import("../src/server/version-archive");
const { saveCrdtSnapshot } = await import("../src/server/crdt-store");
const { readDocWithArchive } = await import("../src/server/doc-crdt");

function textAt(v: number): string {
  return Array.from({ length: 30 }, (_, p) => `Paragraph ${p} reads as it did at version ${p === v % 30 ? v : 0}.`).join("\n\n") + "\n";
}

function docWith(n: number): Y.Doc {
  const doc = createDoc();
  for (let v = 0; v < n; v++) appendVersion(doc, textAt(v));
  setMarkdown(doc, textAt(n - 1));
  acceptRevisions(doc, "all", null);
  return doc;
}

beforeEach(() => {
  archive.clear();
  crdtRow = null;
  failArchive = null;
  nullRows = false;
  fake.calls.length = 0;
});
afterEach(() => {
  delete process.env.VERSION_ARCHIVE;
});

describe("archivingOn", () => {
  it("is on unless VERSION_ARCHIVE=off", () => {
    expect(archivingOn()).toBe(true);
    process.env.VERSION_ARCHIVE = "off";
    expect(archivingOn()).toBe(false);
  });
});

describe("writeArchive and readArchive", () => {
  const entry = (n: number): ArchivedVersion => ({ index: n, entry: { at: n, full: `v${n}`, added: 1, removed: 0 }, changes: n });
  const below = (n: number) => [{ from: 0, below: n }];

  it("writes nothing for nothing", async () => {
    await writeArchive("doc_1", []);
    expect(fake.calls).toEqual([]);
  });

  it("keeps the first entry an index was given", async () => {
    await writeArchive("doc_1", [entry(0), entry(1)]);
    await writeArchive("doc_1", [{ index: 1, entry: { at: 9, full: "other", added: 0, removed: 0 }, changes: 7 }]);
    expect(await readArchive("doc_1", below(2))).toEqual([entry(0), entry(1)]);
    expect(opArgs(fake.calls[0], "upsert")[1]).toEqual({ onConflict: "doc_id,idx", ignoreDuplicates: true });
  });

  it("reads in pages until it has every version below the bound", async () => {
    await writeArchive("doc_1", Array.from({ length: 2500 }, (_, i) => entry(i)));
    fake.calls.length = 0;
    const read = await readArchive("doc_1", below(2300));
    expect(read.map((r) => r.index)).toEqual(Array.from({ length: 2300 }, (_, i) => i));
    expect(fake.calls.map((c) => opArgs(c, "gte")[1])).toEqual([0, 1000, 2000]);
  });

  it("reads only the ranges asked, each once", async () => {
    await writeArchive("doc_1", Array.from({ length: 100 }, (_, i) => entry(i)));
    fake.calls.length = 0;
    const read = await readArchive("doc_1", [{ from: 60, below: 63 }, { from: 5, below: 7 }, { from: 61, below: 65 }]);
    expect(read.map((r) => r.index)).toEqual([5, 6, 60, 61, 62, 63, 64]);
    expect(fake.calls.map((c) => [opArgs(c, "gte")[1], opArgs(c, "lt")[1]])).toEqual([[5, 7], [60, 65]]);
  });

  it("stops at a short page", async () => {
    await writeArchive("doc_1", [entry(0)]);
    expect(await readArchive("doc_1", below(5))).toEqual([entry(0)]);
    expect(await readArchive("doc_1", [])).toEqual([]);
  });

  it("takes no rows as none", async () => {
    nullRows = true;
    expect(await readArchive("doc_1", below(3))).toEqual([]);
  });

  it("says which document's archive failed", async () => {
    failArchive = "permission denied";
    await expect(writeArchive("doc_1", [entry(0)])).rejects.toThrow("archiving 1 versions of doc_1: permission denied");
    await expect(readArchive("doc_1", below(1))).rejects.toThrow("reading the archived versions of doc_1: permission denied");
    // Each call waits out the retry back-off first.
  }, 15_000);
});

describe("archiveBeforeSave", () => {
  it("does nothing when archiving is off or there is nothing to move", async () => {
    expect(await archiveBeforeSave("doc_1", snapshot(docWith(10)))).toBeNull();
    process.env.VERSION_ARCHIVE = "off";
    expect(await archiveBeforeSave("doc_1", snapshot(docWith(130)))).toBeNull();
    expect(fake.calls).toEqual([]);
  });

  it("writes the oldest versions to the archive and gives back the smaller state", async () => {
    const doc = docWith(130);
    const state = await archiveBeforeSave("doc_1", snapshot(doc));
    expect(state).not.toBeNull();
    const kept = restore(state!);
    expect(archivedCount(kept)).toBe(80);
    expect([...archive.keys()]).toEqual(Array.from({ length: 80 }, (_, i) => i));
    expect(state!.length).toBeLessThan(snapshot(doc).length);
  });
});

describe("saveCrdtSnapshot", () => {
  it("still saves the edit when the archive cannot be written", async () => {
    failArchive = 'relation "docs.doc_versions" does not exist';
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const saved = await saveCrdtSnapshot("doc_1", snapshot(docWith(130)));
    expect(saved.changed).toBe(true);
    expect(archivedCount(restore(saved.state))).toBe(0);
    expect(error).toHaveBeenCalledWith(expect.stringContaining("[archiving versions]"), expect.any(Error));
    error.mockRestore();
  });

  it("archives on the way in and stores the smaller state", async () => {
    const doc = docWith(130);
    const saved = await saveCrdtSnapshot("doc_1", snapshot(doc));
    expect(saved).toMatchObject({ version: 1, changed: true });
    expect(saved.delta).toEqual(saved.state);
    expect(crdtRow?.state).toBe(bytesToBase64(saved.state));
    expect(archivedCount(restore(saved.state))).toBe(80);
  });

  it("sends live peers a delta that drops the archived versions from their copy", async () => {
    const doc = docWith(90);
    await saveCrdtSnapshot("doc_1", snapshot(doc));
    expect(archive.size).toBe(0);
    const peer = restore(snapshot(doc));

    for (let v = 90; v < 130; v++) appendVersion(doc, textAt(v));
    const saved = await saveCrdtSnapshot("doc_1", snapshot(doc));
    expect(saved.version).toBe(2);
    Y.applyUpdate(peer, saved.delta!);
    expect(archivedCount(peer)).toBe(80);
    expect(listVersions(peer)[0].index).toBe(80);
    expect(versionCount(peer)).toBe(130);
  });

  it("does not bring archived versions back when an old copy is saved again", async () => {
    const doc = docWith(130);
    const old = snapshot(doc);
    await saveCrdtSnapshot("doc_1", old);
    const again = await saveCrdtSnapshot("doc_1", old);
    expect(again.changed).toBe(false);
    expect(archivedCount(restore(again.state))).toBe(80);
  });

  it("keeps the archived versions' bytes out when an old copy brings an edit", async () => {
    const doc = docWith(400);
    const old = snapshot(doc);
    const first = await saveCrdtSnapshot("doc_1", old);
    const behind = restore(old);
    setMarkdown(behind, "# Edited on a copy from before\n");
    const saved = await saveCrdtSnapshot("doc_1", snapshot(behind));
    expect(saved.changed).toBe(true);
    expect(saved.state.length).toBeLessThan(first.state.length * 1.1);
    expect(getMarkdown(restore(saved.state))).toBe("# Edited on a copy from before\n");
  });

  it("saves without archiving when archiving is off", async () => {
    process.env.VERSION_ARCHIVE = "off";
    const saved = await saveCrdtSnapshot("doc_1", snapshot(docWith(130)));
    expect(archivedCount(restore(saved.state))).toBe(0);
    expect(archive.size).toBe(0);
  });
});

describe("readDocWithArchive", () => {
  it("reads the archive only for a document that has one, and only as far as asked", async () => {
    const doc = docWith(130);
    const all = versionContents(doc);
    await saveCrdtSnapshot("doc_1", snapshot(doc));

    fake.calls.length = 0;
    const none = await readDocWithArchive("doc_1", "", (_d, archived) => archived.length, () => []);
    expect(none).toBe(0);
    expect(fake.calls.every((c) => c.table === "doc_crdt")).toBe(true);
    // One version's text: its keyframe up to it.
    const one = await readDocWithArchive("doc_1", "", (_d, archived) => archived.map((a) => a.index), (d) => archiveRanges(d, { texts: [45] }));
    expect(one).toEqual(Array.from({ length: 6 }, (_, i) => 40 + i));
    const first = await readDocWithArchive("doc_1", "", (d) => versionContents(d)[0] === all[80], () => []);
    expect(first).toBe(true);
  });

  it("reads no archive for a document without one, nor for a seed", async () => {
    await saveCrdtSnapshot("doc_1", snapshot(docWith(10)));
    fake.calls.length = 0;
    expect(await readDocWithArchive("doc_1", "", (_d, archived) => archived.length, (d) => archiveRanges(d, { from: 0 }))).toBe(0);
    expect(fake.calls.every((c) => c.table === "doc_crdt")).toBe(true);
    crdtRow = null;
    expect(await readDocWithArchive("doc_2", "# Seed\n", (d) => versionCount(d), () => [])).toBe(0);
  });
});

describe("withVersion", () => {
  it("reads the archive only when the version turns out archived, from its keyframe", async () => {
    await writeArchive("doc_1", Array.from({ length: 30 }, (_, i) => ({ index: i, entry: { at: i, full: `v${i}`, added: 1, removed: 0 }, changes: 0 })));
    fake.calls.length = 0;
    const read = await withVersion("doc_1", 25, async (archived) => {
      if (archived.length === 0) throw new ArchivedVersionError(25);
      return archived.map((a) => a.index);
    });
    expect(read).toEqual([20, 21, 22, 23, 24, 25]);
    archive.clear();
    await writeArchive("doc_1", [{ index: 0, entry: { at: 0, full: "v0", added: 1, removed: 0 }, changes: 0 }]);
    const seen: number[] = [];
    const result = await withVersion("doc_1", 0, async (archived) => {
      seen.push(archived.length);
      if (archived.length === 0) throw new ArchivedVersionError(0);
      return "read";
    });
    expect([result, seen]).toEqual(["read", [0, 1]]);

    expect(await withVersion("doc_1", 0, async () => "live")).toBe("live");
    await expect(withVersion("doc_1", 0, async () => Promise.reject(new Error("No version 0")))).rejects.toThrow("No version 0");
  });
});
