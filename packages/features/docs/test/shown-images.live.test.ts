import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { configureSupabase } from "@markbase/server/supabase";
import { CALLER_HEADER, serializeCaller, type Caller } from "@markbase/shared/auth";
import { namesAdded, refNames } from "@markbase/shared/asset-refs";
import { acceptRevisions, bytesToBase64, getMarkdown, restore, setMarkdown, snapshot } from "@markbase/shared/docs";

// Who sees which image of a shared document, asked of the API the way the app,
// an agent, a guest and a published page ask it, against a real Supabase
// (migration 20261224150000_shown_images.sql). Runs only when SUPABASE_URL and
// SUPABASE_KEY (the secret key) are set; skips in plain CI.

const URL = process.env.SUPABASE_URL;
const KEY = process.env.SUPABASE_KEY;
const FIRST = "# Post\n\n![a](assets/plan.png)\n\n![[logo.png]]\n";

describe.skipIf(!URL || !KEY)("the images of a shared document (live)", () => {
  const run = Date.now().toString(36);
  let admin: SupabaseClient;
  let H: typeof import("../src/handlers");
  let S: typeof import("../src/server");
  const ids = {} as Record<"olga" | "tim", string>;
  let vault: string;
  let doc: string;

  const person = (who: "olga" | "tim") => ({ via: "session", ownerId: ids[who], email: `${who}-${run}@example.com` }) as Caller;
  const agent = (who: "olga" | "tim") => ({ via: "api_key", ownerId: ids[who], key: { id: `key-${run}`, provider: "claude_code", capability: null } }) as Caller;
  type Handler = { handle: (req: Request, params: Record<string, string>) => Promise<Response> };

  async function call(handler: Handler, caller: Caller | null, params: Record<string, string>, body?: object, query = "", headers: Record<string, string> = {}) {
    const res = await handler.handle(
      new Request(`https://markbase.local/api/v1/x${query}`, {
        method: body ? "POST" : "GET",
        headers: { ...(caller ? { [CALLER_HEADER]: serializeCaller(caller) } : {}), "content-type": "application/json", ...headers },
        body: body && JSON.stringify(body),
      }),
      params,
    );
    return { status: res.status, body: await res.json().catch(() => ({})) };
  }
  async function shown(caller: Caller | null, headers = {}): Promise<string[] | number> {
    const res = await call(H.listAssetsEndpoint, caller, {}, undefined, `?doc=${doc}&urls=0`, headers);
    return res.status === 200 ? res.body.assets.map((a: { path: string }) => a.path) : res.status;
  }
  /** Change the text the way an open editor does: load, edit, post the whole state. */
  async function type(caller: Caller, change: (text: string) => string, headers = {}) {
    const snap = (await S.loadCrdtSnapshot(doc))!;
    const copy = restore(snap.state);
    const before = getMarkdown(copy);
    setMarkdown(copy, change(before));
    const res = await call(H.writeCrdtEndpoint, caller, { id: doc }, { state: bytesToBase64(snapshot(copy)), images: namesAdded(refNames(before), refNames(getMarkdown(copy))) }, "", headers);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  }
  const FULL = ["assets/logo.png", "assets/plan.png"];
  let link: Record<string, string>;

  beforeAll(async () => {
    configureSupabase(URL!, KEY!);
    admin = createClient(URL!, KEY!, { auth: { persistSession: false } });
    H = await import("../src/handlers");
    S = await import("../src/server");
    for (const who of ["olga", "tim"] as const) {
      const { data, error } = await admin.auth.admin.createUser({ email: `${who}-${run}@example.com`, password: `pw-${run}-Aa1!`, email_confirm: true });
      if (error) throw error;
      ids[who] = data.user.id;
    }
    const db = admin.schema("docs");
    vault = (await db.from("vaults").insert({ name: `Images ${run}`, owner_id: ids.olga }).select("id").single().throwOnError()).data.id;
    await db.from("assets").insert(["plan", "logo", "secret", "new"].map((n) => ({ vault_id: vault, owner_id: ids.olga, path: `assets/${n}.png`, sha256: n, size_bytes: 1 }))).throwOnError();
    const made = await call(H.createDocEndpoint, person("olga"), {}, { title: "Post", path: "Post.md", content: FIRST, vault_id: vault });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    doc = made.body.doc.id;
    await db.from("members").insert({ doc_id: doc, user_id: ids.tim, capability: "editor" }).throwOnError();
    link = { "x-share-token": (await call(H.createLinkEndpoint, person("olga"), { id: doc }, { mode: "guest", capability: "viewer" })).body.link.token };
  }, 30_000);

  afterAll(async () => {
    const all = Object.values(ids);
    await admin.schema("docs").from("vaults").delete().in("owner_id", all);
    await admin.schema("docs").from("documents").delete().in("owner_id", all);
    await admin.schema("docs").from("assets").delete().in("owner_id", all);
    for (const id of all) await admin.auth.admin.deleteUser(id);
  });

  it("shows what the owner put there to everyone who can read the document", async () => {
    for (const who of [person("olga"), agent("olga"), person("tim"), agent("tim")]) expect(await shown(who)).toEqual(FULL);
    expect(await shown(null, link)).toEqual(FULL);
    expect(await shown(null)).toBe(401);
  });

  it("does not open another image of the vault to an editor who types its name", async () => {
    await type(person("tim"), (t) => `${t}\n![x](assets/secret.png)\n`);
    for (const who of [person("tim"), agent("tim")]) expect(await shown(who)).toEqual(FULL);
    expect(await shown(null, link)).toEqual(FULL);
    expect(await shown(person("olga"))).toEqual([...FULL, "assets/secret.png"]);
    const one = await call(H.listAssetsEndpoint, person("tim"), {}, undefined, `?doc=${doc}&path=assets/secret.png`);
    expect(one.status).toBe(404);
  });

  it("nor by any spelling, by an agent's edit, or as a guest", async () => {
    const edit = await call(H.editDocEndpoint, agent("tim"), { id: doc }, { quote: "# Post", insert: "# Post\n\n<img src=\"assets/new.png\">" });
    expect(edit.status, JSON.stringify(edit.body)).toBe(200);
    await type(person("tim"), (t) => `${t}\n![[secret.png]]\n\n![y](/assets/secret%2Epng)\n`);
    expect(await shown(person("tim"))).toEqual(FULL);
    // The owner's next edit elsewhere in the text does not take it on.
    await type(person("olga"), (t) => t.replace("# Post", "# The post"));
    expect(await shown(person("tim"))).toEqual(FULL);
  });

  it("nor by moving the document to where a name means another file", async () => {
    const move = (who: "olga" | "tim", path: string) => call(H.renameDocEndpoint, person(who), { id: doc }, { path }).then((r) => r.status);
    expect(await move("tim", "Private/Post.md")).toBe(403);
    expect(await move("tim", "Renamed.md")).toBe(200);
    expect(await move("olga", "Notes/Post.md")).toBe(200);
    expect(await shown(person("tim"))).toEqual(FULL);
  });

  it("shows an image the owner adds later, and one an editor cuts and pastes back", async () => {
    await type(person("olga"), (t) => `${t}\n![n](assets/new.png)\n`);
    const now = ["assets/logo.png", "assets/new.png", "assets/plan.png"];
    expect(await shown(person("tim"))).toEqual(now);
    await type(person("tim"), (t) => t.replace("![a](assets/plan.png)", ""));
    expect(await shown(person("tim"))).toEqual(["assets/logo.png", "assets/new.png"]);
    await type(person("tim"), (t) => `![a](assets/plan.png)\n\n${t}`);
    expect(await shown(person("tim"))).toEqual(now);
  });

  it("shows a published page the same ones", async () => {
    await S.editDocCrdt(doc, "", { actor: { kind: "user", userId: ids.olga, name: "Olga" } }, (d) => acceptRevisions(d, "all", null));
    const published = await call(H.publishEndpoint, person("olga"), { id: doc }, {});
    expect(published.status, JSON.stringify(published.body)).toBe(200);
    // Its text names assets/secret.png too: Tim put it there, and Olga accepted his words.
    expect((await S.publishedTabText(doc))?.markdown).toContain("secret.png");
    expect(await shown(null)).toEqual(["assets/logo.png", "assets/new.png", "assets/plan.png"]);
  });
});
