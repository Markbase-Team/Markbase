import { beforeEach, describe, expect, it, vi } from "vitest";
import { applyAnchoredEdit, createDoc, getMarkdown, listVersions, restore, setMarkdown, snapshot } from "@markbase/shared/docs";
import type { Actor } from "../src/server/auth";

// Many agents editing one document at the same moment: every edit lands, is
// credited to its own writer, and the ones that arrive together share a save.

const TEXT = "# Board\n\n| A1x | A2x | A3x |\n| --- | --- | --- |\n";
let stored: { state: Uint8Array; version: number } | null;
let saves: { account: string | null }[];
let broadcasts: Uint8Array[];
/** Run before a save looks at what is stored: another instance's write. */
let meanwhile: (() => void) | null;
/** The save lands, but its answer is lost and it is sent again. */
let answerLost = false;

vi.mock("../src/server/properties", () => ({ indexDocProperties: async () => true }));
vi.mock("../src/server/documents", () => ({ mirrorDocContent: async () => undefined }));
vi.mock("../src/server/crdt-store", () => ({
  SAVE_ATTEMPTS: 4,
  afterLostRace: async () => undefined,
  loadCrdtSnapshot: async () => {
    await new Promise((r) => setTimeout(r, 1));
    return stored;
  },
  saveCrdtSnapshot: async (_id: string, state: Uint8Array, by: { account: string | null }, onto: { version: number } | null) => {
    await new Promise((r) => setTimeout(r, 1));
    meanwhile?.();
    if ((stored?.version ?? 0) !== (onto?.version ?? 0)) return null;
    stored = { state, version: (stored?.version ?? 0) + 1 };
    saves.push(by);
    if (answerLost) {
      answerLost = false;
      return null;
    }
    return { version: stored.version, changed: true, delta: state, state };
  },
  broadcastCrdt: async (_id: string, update: Uint8Array) => void broadcasts.push(update),
}));

const { editDocCrdt, oncePerDoc, readDocCrdt } = await import("../src/server/doc-crdt");

const agent = (name: string, userId = "owner"): Actor => ({ kind: "agent", userId, name });
const swap = (by: Actor, quote: string, insert: string) =>
  editDocCrdt("d", "", { actor: by }, (doc) => void applyAnchoredEdit(doc, { quote, insert }));
const now = () => getMarkdown(restore(stored!.state));
const writers = () => listVersions(restore(stored!.state)).map((v) => v.agents?.[0] ?? v.author);

beforeEach(async () => {
  stored = null;
  saves = [];
  broadcasts = [];
  meanwhile = null;
  answerLost = false;
  await editDocCrdt("d", TEXT, { actor: agent("maker") }, () => undefined);
  saves = [];
  broadcasts = [];
});

describe("edits of one document that arrive together", () => {
  it("all land, each in its writer's name, in far fewer saves", async () => {
    const text = `# Board\n\n${Array.from({ length: 50 }, (_, i) => `sq${i}. x`).join("\n\n")}\n`;
    await editDocCrdt("d", "", { actor: agent("maker") }, (doc) => setMarkdown(doc, text));
    saves = [];
    await Promise.all(Array.from({ length: 50 }, (_, i) => swap(agent(`a${i}`), `sq${i}. x`, `sq${i}. y`)));
    expect(now().match(/\. y/g)).toHaveLength(50);
    expect(new Set(writers().slice(2)).size).toBe(50);
    expect(saves.length).toBeLessThanOrEqual(2);
    expect(broadcasts.length).toBe(saves.length + 1);
  });

  it("refuses the one whose passage a rival changed first, and only that one", async () => {
    const results = await Promise.allSettled([
      swap(agent("first"), "A3x", "A3f"),
      swap(agent("red"), "A1x", "A1r"),
      swap(agent("blue"), "A1x", "A1b"),
      swap(agent("green"), "A2x", "A2g"),
    ]);
    expect(results.map((r) => r.status)).toEqual(["fulfilled", "fulfilled", "rejected", "fulfilled"]);
    expect(now()).toContain("| A1r | A2g | A3f |");
    expect(writers()).toEqual(["maker", "first", "red", "green"]);
  });

  it("leaves nothing behind of an edit that throws half way", async () => {
    const half = editDocCrdt("d", "", { actor: agent("bad") }, (doc) => {
      setMarkdown(doc, "gone");
      throw new Error("half way");
    });
    const [, bad, good] = await Promise.allSettled([swap(agent("first"), "A3x", "A3f"), half, swap(agent("good"), "A1x", "A1g")]);
    expect([bad.status, good.status]).toEqual(["rejected", "fulfilled"]);
    expect(now()).toContain("| A1g | A2x | A3f |");
    expect(writers()).toEqual(["maker", "first", "good"]);
  });

  it("saves an edit that changes images apart from other accounts' edits, in its own account's name", async () => {
    await Promise.all([
      swap(agent("first"), "A3x", "A3f"),
      swap(agent("one"), "A1x", "A1o"),
      swap(agent("guest", "someone-else"), "A2x", "![](assets/secret.png)"),
      swap(agent("two"), "A1o", "A1t"),
    ]);
    expect(saves.map((s) => s.account)).toEqual(["owner", "owner", "someone-else", "owner"]);
    expect(now()).toContain("| A1t | ![](assets/secret.png) | A3f |");
  });
});

describe("a race with another instance", () => {
  /** Another instance changes the text while this one is saving. */
  const elsewhere = (was: string, is: string) => () => {
    meanwhile = null;
    const doc = restore(stored!.state);
    setMarkdown(doc, getMarkdown(doc).replace(was, is));
    stored = { state: snapshot(doc), version: stored!.version + 1 };
  };

  it("makes the edit again on the newer text, keeping both", async () => {
    meanwhile = elsewhere("A2x", "A2z");
    await swap(agent("red"), "A1x", "A1r");
    expect(now()).toContain("| A1r | A2z | A3x |");
  });

  it("refuses the edit when the other one took its passage, instead of merging the two", async () => {
    meanwhile = elsewhere("A1x", "A1z");
    await expect(swap(agent("red"), "A1x", "A1r")).rejects.toThrow(/anchor not found/i);
    expect(now()).toContain("| A1z | A2x | A3x |");
  });

  it("gives up, and says so, when it never wins", async () => {
    meanwhile = () => (stored = { state: snapshot(createDoc(TEXT)), version: stored!.version + 1 });
    await expect(swap(agent("red"), "A1x", "A1r")).rejects.toThrow(/lost the race/);
  });

  it("knows its own save when the answer to it was lost, and does not edit twice", async () => {
    answerLost = true;
    await editDocCrdt("d", "", { actor: agent("red") }, (doc) => setMarkdown(doc, `${getMarkdown(doc)}\nhello\n`));
    expect(now().match(/hello/g)).toHaveLength(1);
    expect(writers()).toEqual(["maker", "red"]);
  });
});

describe("reads of one document that arrive together", () => {
  it("never see a snapshot loaded before they asked, and share what the document alone decides", async () => {
    const work = vi.fn(getMarkdown);
    const shared = oncePerDoc(work);
    const early = readDocCrdt("d", "", shared);
    await swap(agent("red"), "A1x", "A1r");
    const late = await Promise.all(Array.from({ length: 20 }, () => readDocCrdt("d", "", shared)));
    await early;
    expect(late.every((t) => t.includes("A1r"))).toBe(true);
    expect(work.mock.calls.length).toBeLessThanOrEqual(3);
  });
});
