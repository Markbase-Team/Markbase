import { describe, it, expect, vi } from "vitest";
import { createDoc, getMarkdown, setMarkdown } from "../../src/docs/crdt";
import { mergeSnapshot } from "../../src/docs/crdt-merge";
import { restore, snapshot } from "../../src/docs/sync";
import { VersionTracker } from "../../src/docs/version-tracker";
import { checkpoint, listVersions, versionContent, versionCount } from "../../src/docs/versions";
import { SyncSession, type DocStore, type DocPubSub } from "../../src/docs/transport";

// In-memory store + pub/sub so the sync lifecycle is testable without Supabase.
// The store is async, mirroring a real backend.
class FakeStore implements DocStore {
  saves = 0;
  private blobs = new Map<string, Uint8Array>();
  async load(id: string): Promise<Uint8Array | null> {
    return this.blobs.get(id) ?? null;
  }
  async save(id: string, snap: Uint8Array): Promise<void> {
    this.blobs.set(id, snap);
    this.saves++;
  }
}

class FakeBus implements DocPubSub {
  private subs = new Map<string, Set<(u: Uint8Array) => void>>();
  publishes = 0;
  publish(id: string, update: Uint8Array): void {
    this.publishes++;
    for (const h of this.subs.get(id) ?? []) h(update);
  }
  subscribe(id: string, onUpdate: (u: Uint8Array) => void): () => void {
    let set = this.subs.get(id);
    if (!set) this.subs.set(id, (set = new Set()));
    set.add(onUpdate);
    return () => set!.delete(onUpdate);
  }
}

describe("SyncSession: two clients converge over the bus", () => {
  it("a local edit propagates to another session", async () => {
    const store = new FakeStore(), bus = new FakeBus();
    const a = await SyncSession.open("d1", createDoc("# Doc\n"), store, bus);
    const b = await SyncSession.open("d1", createDoc(), store, bus);
    setMarkdown(a.doc, "# Doc\n\nfrom A\n", "editor");
    expect(getMarkdown(b.doc)).toContain("from A");
    a.close();
    b.close();
  });
});

describe("SyncSession: persistence", () => {
  it("coalesces rapid edits instead of writing a snapshot per keystroke", async () => {
    const store = new FakeStore(), bus = new FakeBus();
    const a = await SyncSession.open("d2", createDoc("start\n"), store, bus);
    const afterOpen = store.saves; // the seed write for an empty store

    setMarkdown(a.doc, "start\nline one\n", "editor");
    setMarkdown(a.doc, "start\nline one\nline two\n", "editor");
    await Promise.resolve();

    // A snapshot is the WHOLE document; typing must not upload it per edit.
    expect(store.saves).toBe(afterOpen);
    // But every edit goes out live — that is what other peers need.
    expect(bus.publishes).toBe(2);

    // And nothing is lost: closing writes whatever the debounce was holding.
    a.close();
    expect(store.saves).toBe(afterOpen + 1);

    const fresh = await SyncSession.open("d2", createDoc(), store, bus);
    expect(getMarkdown(fresh.doc)).toContain("line two");
    fresh.close();
  });

  it("flush() persists without waiting out the debounce", async () => {
    const store = new FakeStore(), bus = new FakeBus();
    const a = await SyncSession.open("d3", createDoc("start\n"), store, bus);
    const afterOpen = store.saves;
    setMarkdown(a.doc, "start\nreconciled\n", "editor");
    expect(store.saves).toBe(afterOpen);
    a.flush();
    expect(store.saves).toBe(afterOpen + 1);
    a.close();
  });
});

describe("SyncSession: no echo loop", () => {
  it("a received remote update is not re-published", async () => {
    const store = new FakeStore(), bus = new FakeBus();
    const a = await SyncSession.open("d3", createDoc("base\n"), store, bus);
    const b = await SyncSession.open("d3", createDoc(), store, bus);
    const before = bus.publishes;
    setMarkdown(a.doc, "base\nX\n", "editor"); // one logical publish from A
    expect(bus.publishes).toBe(before + 1); // B did not re-publish it
    expect(getMarkdown(a.doc)).toBe(getMarkdown(b.doc));
    a.close();
    b.close();
  });
});

describe("SyncSession: whose images a save carries", () => {
  it("names the images added here, not the ones heard of, and says so again after a failed save", async () => {
    const store = new FakeStore(), bus = new FakeBus();
    const told: (string[] | undefined)[] = [];
    let fail = true;
    const mine: DocStore = {
      load: (id) => store.load(id),
      save: async (id, snap, images) => {
        told.push(images);
        if (fail) throw new Error("offline");
        await store.save(id, snap);
      },
    };
    const theirs = await SyncSession.open("d9", createDoc("Hello\n"), store, bus);
    const a = await SyncSession.open("d9", createDoc(), mine, bus);
    const unhandled: unknown[] = [];
    const onUnhandled = (e: unknown) => unhandled.push(e);
    process.on("unhandledRejection", onUnhandled);
    setMarkdown(theirs.doc, "Hello\n![s](secret.png)\n", "editor");
    setMarkdown(a.doc, `${getMarkdown(a.doc)}![b](b.png)\n`, "editor");
    a.flush();
    await new Promise((r) => setTimeout(r));
    process.off("unhandledRejection", onUnhandled);
    fail = false;
    setMarkdown(a.doc, `${getMarkdown(a.doc)}words\n`, "editor");
    a.flush();
    expect(told).toEqual([["b.png"], ["b.png"]]);
    a.close();
    theirs.close();
  });
});

// On 2026-12-24 a browser tab lost its channel, went on showing the text of an
// hour before, and recorded that text as a version when its person typed: the
// history read as if they had deleted an agent's lines.
describe("SyncSession: a client that missed edits", () => {
  /** A cloud that merges what it is sent, and a bus whose connection can drop. */
  async function behind() {
    let state = snapshot(createDoc("# Doc\n\n- one\n\n- two\n"));
    let joined = (): void => {};
    let reachable = true;
    const store: DocStore = {
      load: async () => {
        if (!reachable) throw new Error("offline");
        return state;
      },
      save: async (_id, s) => void (state = mergeSnapshot(state, s).state),
    };
    const bus: DocPubSub = {
      publish: () => {},
      subscribe: (_id, _onUpdate, onJoined) => {
        joined = onJoined ?? joined;
        return () => {};
      },
    };
    const session = await SyncSession.open("d", createDoc(), store, bus);
    const agent = restore(state);
    setMarkdown(agent, getMarkdown(agent).replace("- one", "- one, by an agent"));
    checkpoint(agent, { agents: ["claude"] });
    state = mergeSnapshot(state, snapshot(agent)).state;
    return { session, rejoin: () => joined(), offline: () => void (reachable = false) };
  }

  it("fetches them when its channel is joined again", async () => {
    const { session, rejoin } = await behind();
    expect(getMarkdown(session.doc)).not.toContain("by an agent");
    rejoin();
    await vi.waitFor(() => expect(getMarkdown(session.doc)).toContain("by an agent"));
    session.close();
  });

  it("records what was typed on top of them, and still as its own", async () => {
    const { session } = await behind();
    const versions = new VersionTracker(session.doc, "editor");
    setMarkdown(session.doc, getMarkdown(session.doc).replace("- two", "- two, typed"), "editor");
    expect(await session.catchUp()).toBe(true);
    const later = Date.now() + 10 * 60_000;
    expect(versions.due(later)).toBe(true);
    expect(versions.record({ author: "Jessie" }, later)).toBe(true);
    const last = versionCount(session.doc) - 1;
    expect(versionContent(session.doc, last)).toBe("# Doc\n\n- one, by an agent\n\n- two, typed\n");
    expect(listVersions(session.doc)[last]).toMatchObject({ author: "Jessie", added: 2, removed: 0 });
    session.close();
  });

  it("shows an edit made this moment like one the channel brought", async () => {
    const { session } = await behind();
    const origins: unknown[] = [];
    session.doc.on("update", (_u: Uint8Array, origin: unknown) => origins.push(origin));
    expect(await session.catchUp({ live: true })).toBe(true);
    expect(origins).toEqual(["remote"]);
    session.close();
  });

  it("says so when it cannot ask", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { session, offline } = await behind();
    offline();
    expect(await session.catchUp()).toBe(false);
    session.close();
    warn.mockRestore();
  });
});

describe("SyncSession: a missed update", () => {
  it("fetches what it missed as soon as an update made on it arrives", async () => {
    const store = new FakeStore(), bus = new FakeBus();
    const server = createDoc("one\n");
    await store.save("gap", snapshot(server));
    const reader = await SyncSession.open("gap", createDoc(), store, bus);
    const updates: Uint8Array[] = [];
    server.on("update", (u: Uint8Array) => updates.push(u));
    setMarkdown(server, "one two\n");
    setMarkdown(server, "one two three\n");
    await store.save("gap", snapshot(server));

    bus.publish("gap", updates[1]); // the first never arrived
    await vi.waitFor(() => expect(getMarkdown(reader.doc)).toBe("one two three\n"));
    reader.close();
  });
});
