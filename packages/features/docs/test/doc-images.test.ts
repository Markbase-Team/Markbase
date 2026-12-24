import { beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { createDoc, getMarkdown, setMarkdown } from "@markbase/shared/docs/crdt";
import { restore, snapshot } from "@markbase/shared/docs/sync";

// Which images a document shows to people other than its owner: the ones its
// owner put there, whoever's save carries them.

const rpc = vi.fn(async (_name: string, _args: { base: string[]; added: string[] }) => ({ error: null }));
vi.mock("@markbase/server/supabase", () => ({ supabase: { schema: () => ({ rpc }) } }));
const { keepImages, shownTo } = await import("../src/server/doc-images");

const OWNER = "olga";
const A = "![a](a.png)\n";
const SECRET = "![s](assets/secret.png)\n";
const held = (shown_images: string[] | null = null, content = "") => ({ owner_id: OWNER, shown_images, content });

/** A second client's copy of `doc`, after it has changed the text. */
function edited(doc: Y.Doc, change: (text: string) => string): Y.Doc {
  const copy = restore(snapshot(doc));
  setMarkdown(copy, change(getMarkdown(copy)));
  return copy;
}
/** One save, as the store makes it, and what it recorded. */
async function save(account: string | null, stored: Y.Doc | null, incoming: Y.Doc, shown: string[] | null = null, images?: string[], content = "") {
  const from = stored && snapshot(stored);
  const update = snapshot(incoming);
  await keepImages("d1", held(shown, content), { account, ...(images ? { images } : {}) }, from, from ? Y.mergeUpdates([from, update]) : update);
  return rpc.mock.calls.at(-1)?.[1] ?? null;
}
beforeEach(() => rpc.mockClear());

describe("keepImages", () => {
  const start = () => createDoc(`Hello\n\n${A}`);

  it("records nothing while only the owner changes what is shown, or others change the words", async () => {
    const doc = start();
    expect(await save(OWNER, doc, edited(doc, (t) => t + SECRET))).toBeNull();
    expect(await save(OWNER, doc, edited(doc, (t) => t + SECRET), null, ["assets/secret.png"])).toBeNull();
    expect(await save("tim", doc, edited(doc, (t) => t.replace("Hello", "Hi")))).toBeNull();
    expect(await save(OWNER, null, start())).toBeNull();
  });

  it("starts the list from what was shown when someone else adds or removes an image", async () => {
    const doc = start();
    for (const who of ["tim", null]) {
      expect(await save(who, doc, edited(doc, (t) => t + SECRET))).toEqual({ doc: "d1", base: ["a.png"], added: [] });
      expect(await save(who, doc, edited(doc, (t) => t.replace(A, "")))).toEqual({ doc: "d1", base: ["a.png"], added: [] });
    }
    expect(await save("tim", null, createDoc(A + SECRET), null, undefined, A)).toEqual({ doc: "d1", base: ["a.png"], added: [] });
  });

  it("adds what the owner adds after that, and nothing anyone else does", async () => {
    const doc = createDoc(A + SECRET);
    expect(await save(OWNER, doc, edited(doc, (t) => t + "![b](b.png)\n"), ["a.png"])).toMatchObject({ added: ["b.png"] });
    rpc.mockClear();
    expect(await save("tim", doc, edited(doc, (t) => t + "![b](b.png)\n"), ["a.png"])).toBeNull();
    expect(await save(OWNER, doc, edited(doc, (t) => t + "words"), ["a.png"])).toBeNull();
    // Put there again by the owner, a name someone else typed first is the owner's too.
    expect(await save(OWNER, doc, edited(doc, (t) => t + SECRET), ["a.png"])).toMatchObject({ added: ["assets/secret.png"] });
  });

  it("does not take for the owner's an image their browser only heard of", async () => {
    const doc = start();
    // Tim's edit reaches Olga's open editor live, and her next save carries it before his own does.
    const both = edited(doc, (t) => `${t}![mine](b.png)\n${SECRET}`);
    expect(await save(OWNER, doc, both, null, ["b.png"])).toEqual({ doc: "d1", base: ["a.png"], added: ["b.png"] });
    // Nor one that Tim makes by deleting a letter.
    const typo = createDoc(`${A}![s](assets/xsecret.png)\n`);
    rpc.mockClear();
    expect(await save(OWNER, typo, edited(typo, (t) => t.replace("xsecret", "secret")), ["a.png"], [])).toBeNull();
  });

  it("takes the owner's word for an image someone else's browser saved first", async () => {
    const doc = createDoc(`${A}![mine](b.png)\n`);
    expect(await save(OWNER, doc, doc, ["a.png"], ["b.png"])).toMatchObject({ added: ["b.png"] });
    rpc.mockClear();
    // Only for an image the document shows, and only the owner's.
    expect(await save(OWNER, doc, doc, ["a.png"], ["c.png"])).toBeNull();
    expect(await save("tim", doc, doc, ["a.png"], ["b.png"])).toBeNull();
  });

  it("notices a name in every form a document's files are found by", async () => {
    const doc = start();
    for (const ref of ["![x](<assets/a)b.png>)", '<img src="assets/c.png">', "![[c.png]]"]) {
      rpc.mockClear();
      expect(await save("tim", doc, edited(doc, (t) => `${t}\n${ref}\n`)), ref).toMatchObject({ base: ["a.png"], added: [] });
    }
  });

  it("does not let a target left open take in what the owner types after it", async () => {
    for (const open of ["![x](assets/secret.png#", '<img src="assets/secret.png#']) {
      const doc = createDoc(`${A}\n${open}\n`);
      rpc.mockClear();
      expect(await save(OWNER, doc, edited(doc, (t) => `${t}\nMore (like "this").\n`), ["a.png"]), open).toBeNull();
    }
  });
});

describe("shownTo", () => {
  it("is everything to the owner, and to everyone until there is a list", () => {
    expect(shownTo(OWNER, held(["a.png"]))).toBeNull();
    expect(shownTo("tim", held())).toBeNull();
    expect(shownTo(null, held(["a.png"]))).toEqual(new Set(["a.png"]));
    expect(shownTo("tim", held([]))).toEqual(new Set());
  });
});
