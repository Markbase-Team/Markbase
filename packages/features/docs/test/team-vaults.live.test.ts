import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { configureSupabase } from "@markbase/server/supabase";
import { refName } from "@markbase/shared/asset-refs";
import { CALLER_HEADER, serializeCaller, type Caller } from "@markbase/shared/auth";

// Who can read what in a team's vault, asked of the API the way the app, an
// agent and the synced folder ask it, against a real Supabase (migration
// 20261224160000_team_vaults.sql). Olga owns the vault, Tim is invited and
// joins, Uma is signed in and nobody invited her. Runs only when SUPABASE_URL
// and SUPABASE_KEY (the secret key) are set; skips in plain CI.

const URL = process.env.SUPABASE_URL;
const KEY = process.env.SUPABASE_KEY;

type Who = "olga" | "tim" | "uma";
type Answer = { status: number; body: Record<string, any> };

describe.skipIf(!URL || !KEY)("a team's vault (live)", () => {
  const run = Date.now().toString(36);
  let admin: SupabaseClient;
  let H: typeof import("../src/handlers");
  let S: typeof import("../src/server");
  const ids = {} as Record<Who, string>;
  let vault: string;
  const doc: Record<string, string> = {};
  let link: string;

  const email = (who: Who) => `${who}-${run}@example.com`;
  const person = (who: Who): Caller => ({ via: "session", ownerId: ids[who], email: email(who) }) as Caller;
  const agent = (who: Who): Caller => ({ via: "api_key", ownerId: ids[who], key: { id: `key-${run}`, provider: "claude_code", capability: null } }) as Caller;
  type Handler = { handle: (req: Request, params: Record<string, string>) => Promise<Response> };

  async function call(handler: Handler, caller: Caller, params: Record<string, string> = {}, body?: object | FormData, query = "", headers: Record<string, string> = {}): Promise<Answer> {
    const form = body instanceof FormData;
    const res = await handler.handle(
      new Request(`https://markbase.local/api/v1/x${query}`, {
        method: body ? "POST" : "GET",
        headers: { [CALLER_HEADER]: serializeCaller(caller), ...(form ? {} : { "content-type": "application/json" }), ...headers },
        body: form ? body : body && JSON.stringify(body),
      }),
      params,
    );
    return { status: res.status, body: await res.json().catch(() => ({})) };
  }
  async function write(who: Who, title: string, path?: string, content = `${title} says zebra`): Promise<string> {
    const res = await call(H.createDocEndpoint, person(who), {}, { title, path, content, vault_id: vault });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return (doc[title] = res.body.doc.id);
  }
  const titles = (rows: { title: string }[]) => rows.map((r) => r.title).sort();
  const move = (who: Who, title: string, path: string | null, as = person, headers = {}) => call(H.renameDocEndpoint, as(who), { id: doc[title] }, { path }, "", headers);

  /** Every way there is to come by a document, and what each gives this person of the vault. */
  async function reach(who: Who) {
    const inVault = (rows: { id: string; title: string }[]) => titles(rows.filter((r) => Object.values(doc).includes(r.id)));
    const [list, everything, search, views, feed] = await Promise.all([
      call(H.listDocsEndpoint, person(who), {}, undefined, `?vault=${vault}&content=1`),
      call(H.listDocsEndpoint, agent(who)),
      call(H.searchDocsEndpoint, person(who), {}, undefined, "?q=zebra"),
      S.queryDocuments({ userId: ids[who], contains: {}, limit: 100, vaultId: vault }),
      S.listCrdtChanges(ids[who], "2000-01-01T00:00:00Z", { vaultId: vault }),
    ]);
    const opened: { id: string; title: string }[] = [];
    for (const [title, id] of Object.entries(doc)) {
      const res = await call(H.readDocEndpoint, person(who), { id });
      if (res.status === 200) opened.push({ id, title });
      else expect([title, res.status]).toEqual([title, 404]);
    }
    const byId = new Map(Object.entries(doc).map(([title, id]) => [id, title]));
    return {
      list: inVault(list.body.docs),
      everything: inVault(everything.body.docs),
      search: inVault(search.body.hits),
      views: inVault(views),
      feed: feed.changes.map((c) => byId.get(c.doc_id) ?? "?").sort(),
      opened: inVault(opened),
    };
  }
  const everywhere = (found: string[]) => ({ list: found, everything: found, search: found, views: found, feed: found, opened: found });

  beforeAll(async () => {
    configureSupabase(URL!, KEY!);
    admin = createClient(URL!, KEY!, { auth: { persistSession: false } });
    H = await import("../src/handlers");
    S = await import("../src/server");
    for (const who of ["olga", "tim", "uma"] as const) {
      const { data, error } = await admin.auth.admin.createUser({ email: email(who), password: `pw-${run}-Aa1!`, email_confirm: true });
      if (error) throw error;
      ids[who] = data.user.id;
    }
    const made = await admin.schema("docs").from("vaults").insert({ name: `Work ${run}`, owner_id: ids.olga }).select("id").single();
    if (made.error) throw made.error;
    vault = made.data.id;
    await write("olga", "Plan", "Plan.md");
    await write("olga", "Rates", "Company/Rates.md");
    await write("olga", "Diary", "Private/Diary.md");
  }, 30_000);

  afterAll(async () => {
    const all = Object.values(ids);
    await admin.schema("docs").from("vaults").delete().in("owner_id", all);
    await admin.schema("docs").from("documents").delete().in("owner_id", all);
    await admin.schema("docs").from("assets").delete().in("owner_id", all);
    for (const id of all) await admin.auth.admin.deleteUser(id);
  });

  it("is not made by an invite that does not say what to share", async () => {
    const refused = await call(H.inviteToVaultEndpoint, person("olga"), { id: vault }, { email: email("tim") });
    expect(refused.status).toBe(409);
    expect((await call(H.readVaultEndpoint, person("olga"), { id: vault })).body.vault).toMatchObject({ kind: "personal", role: "owner" });
  });

  it("shares only what its owner chose, with the first invite", async () => {
    for (const who of ["tim", "uma"] as const) expect((await call(H.inviteToVaultEndpoint, person(who), { id: vault }, { email: email(who), share: [] })).status).toBe(403);
    const made = await call(H.inviteToVaultEndpoint, person("olga"), { id: vault }, { email: ` ${email("tim").toUpperCase()} `, share: [{ id: doc.Plan, path: "Plan.md" }, { id: doc.Diary, path: "Private/Diary.md" }] });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    link = made.body.invite.url.split("/v/")[1];
    // An invite alone opens nothing.
    expect(await reach("tim")).toEqual(everywhere([]));
  });

  it("lets in the person invited, and nobody else with the link", async () => {
    expect((await call(H.acceptInviteEndpoint, person("uma"), {}, { token: link })).status).toBe(404);
    expect((await call(H.acceptInviteEndpoint, person("tim"), {}, { token: link })).body).toEqual({ vault_id: vault });
    // Again is no harm to him, and a used link is still nobody else's.
    expect((await call(H.acceptInviteEndpoint, person("tim"), {}, { token: link })).body).toEqual({ vault_id: vault });
    expect((await call(H.acceptInviteEndpoint, person("uma"), {}, { token: link })).status).toBe(404);
    expect((await call(H.listVaultsEndpoint, person("tim"))).body.vaults).toMatchObject([{ id: vault, kind: "team", role: "member" }]);
    expect((await call(H.listVaultsEndpoint, person("uma"))).body.vaults).toEqual([]);
  });

  it("gives each person their own files and the shared ones, by every way in", async () => {
    await write("tim", "Tim loose");
    await write("tim", "Tim private", "Private/Tim private.md");
    await write("tim", "Tim shared", "Knowledge/Tim shared.md");
    expect(await reach("olga")).toEqual(everywhere(["Diary", "Plan", "Rates", "Tim shared"]));
    expect(await reach("tim")).toEqual(everywhere(["Plan", "Tim loose", "Tim private", "Tim shared"]));
    expect(await reach("uma")).toEqual(everywhere([]));
  });

  it("refuses someone who is not in it, at every door", async () => {
    const uma = person("uma");
    expect((await call(H.readVaultEndpoint, uma, { id: vault })).status).toBe(403);
    expect((await call(H.vaultPeopleEndpoint, uma, { id: vault })).status).toBe(403);
    expect((await call(H.vaultDreamEndpoint, uma, { id: vault })).status).toBe(403);
    expect((await call(H.vaultKnownEndpoint, uma, { id: vault })).status).toBe(404);
    expect((await call(H.listAssetsEndpoint, uma, {}, undefined, `?vault=${vault}`)).status).toBe(404);
    expect((await call(H.createDocEndpoint, uma, {}, { title: "In", vault_id: vault, path: "Knowledge/In.md" })).status).toBe(403);
    expect((await call(H.createDocEndpoint, uma, {}, { title: "In", vault_id: vault, path: "Plan.md", adopt: true, content: "x" })).status).toBe(403);
    expect((await call(H.saveViewEndpoint, uma, {}, { name: "v", spec: { filter: { field: "a", op: "exists" } }, vault_id: vault })).status).toBe(403);
    expect((await call(H.removePersonEndpoint, uma, { id: vault, person: ids.tim })).status).toBe(403);
    expect((await move("uma", "Plan", "Knowledge/Mine.md")).status).toBe(404);
    // What only its owner may do.
    const tim = person("tim");
    expect((await call(H.deleteVaultEndpoint, tim, { id: vault })).status).toBe(403);
    expect((await call(H.renameVaultEndpoint, tim, { id: vault }, { name: "Tim's" })).status).toBe(403);
    expect((await call(H.startDreamEndpoint, tim, { id: vault }, {})).status).toBe(403);
    expect((await call(H.makePersonalEndpoint, tim, { id: vault }, {})).status).toBe(403);
    expect((await call(H.vaultPeopleEndpoint, tim, { id: vault })).body).toMatchObject({ role: "member", invites: [] });
  });

  it("is only its author's to hide, and a person's to share", async () => {
    expect((await move("tim", "Plan", "Private/Plan.md")).status).toBe(403);
    expect((await move("tim", "Plan", null)).status).toBe(403);
    expect((await move("olga", "Tim shared", "Tim shared.md")).status).toBe(403);
    expect((await move("tim", "Plan", "Knowledge/Plans/Plan.md")).status).toBe(200);
    expect((await move("olga", "Rates", "Knowledge/Rates.md", agent, { "x-mcp-request": "1" })).status).toBe(403);
    expect((await move("olga", "Plan", "Private/Plan.md")).status).toBe(200);
    expect((await reach("tim")).opened).toEqual(["Tim loose", "Tim private", "Tim shared"]);
    expect((await move("olga", "Plan", "/Knowledge//Plan.md")).status).toBe(200);
    expect((await reach("tim")).opened).toEqual(["Plan", "Tim loose", "Tim private", "Tim shared"]);
    expect((await call(H.deleteDocEndpoint, person("tim"), { id: doc.Plan })).status).toBe(403);
  });

  it("keeps a document shared by itself out of the vault it is in", async () => {
    await admin.schema("docs").from("members").insert({ doc_id: doc.Diary, user_id: ids.tim, capability: "viewer" }).throwOnError();
    const list = await call(H.listDocsEndpoint, person("tim"), {}, undefined, `?vault=${vault}`);
    expect(titles(list.body.docs)).not.toContain("Diary");
    const shared = await call(H.listDocsEndpoint, person("tim"), {}, undefined, "?scope=shared");
    expect(shared.body.docs).toMatchObject([{ title: "Diary", capability: "viewer" }]);
    await admin.schema("docs").from("members").delete().eq("doc_id", doc.Diary).throwOnError();
  });

  it("does not bring back someone else's trashed file, or change their view", async () => {
    await admin.schema("docs").from("documents").update({ deleted_at: new Date().toISOString() }).eq("id", doc.Diary).throwOnError();
    const back = await call(H.createDocEndpoint, person("tim"), {}, { title: "Diary", path: "Private/Diary.md", content: "Diary says zebra", vault_id: vault, adopt: true });
    expect(back.status).toBe(201);
    expect(back.body.doc.id).not.toBe(doc.Diary);
    await admin.schema("docs").from("documents").delete().eq("id", back.body.doc.id).throwOnError();
    await admin.schema("docs").from("documents").update({ deleted_at: null }).eq("id", doc.Diary).throwOnError();

    const spec = { filter: { field: "status", op: "exists" } };
    const olgas = await call(H.saveViewEndpoint, person("olga"), {}, { name: "mine", spec, vault_id: vault });
    const tims = await call(H.saveViewEndpoint, person("tim"), {}, { name: "mine", spec, vault_id: vault });
    expect([olgas.status, tims.status]).toEqual([201, 201]);
    expect((await call(H.listViewsEndpoint, person("tim"), {}, undefined, `?vault=${vault}`)).body.views.map((v: { id: string }) => v.id)).toEqual([tims.body.id]);
  });

  it("shows each person only what they deleted themselves", async () => {
    for (const who of ["olga", "tim"] as const) {
      const id = (await call(H.createDocEndpoint, person(who), {}, { title: `${who} binned`, path: `${who} binned.md`, content: "x", vault_id: vault })).body.doc.id;
      await S.deleteDocument(id);
    }
    const trash = async (who: Who) => titles((await call(H.listTrashEndpoint, person(who), { id: vault })).body.docs).filter((t) => t.endsWith("binned"));
    expect(await trash("olga")).toEqual(["olga binned"]);
    expect(await trash("tim")).toEqual(["tim binned"]);
    expect((await call(H.listTrashEndpoint, person("uma"), { id: vault })).status).toBe(403);
  });

  it("shows a picture to who can open the document it is in", async () => {
    const asset = (who: Who, path: string) => admin.schema("docs").from("assets").insert({ vault_id: vault, owner_id: ids[who], path, sha256: path, size_bytes: 1 }).throwOnError();
    await asset("olga", "assets/secret.png");
    await asset("olga", "assets/plan.png");
    await write("olga", "With picture", "Knowledge/With picture.md", "zebra ![x](assets/plan.png)");
    // A document of Tim's that names Olga's private picture does not get it.
    await write("tim", "Guess", "Guess.md", "zebra ![x](assets/secret.png)");
    const paths = async (who: Who, query: string) => (await call(H.listAssetsEndpoint, person(who), {}, undefined, `${query}&urls=0`)).body.assets.map((a: { path: string }) => a.path);
    expect(await paths("olga", `?vault=${vault}`)).toEqual(["assets/plan.png", "assets/secret.png"]);
    expect(await paths("tim", `?vault=${vault}`)).toEqual(["assets/plan.png"]);
    expect(await paths("tim", `?doc=${doc["With picture"]}`)).toEqual(["assets/plan.png"]);
    expect(await paths("tim", `?doc=${doc.Guess}`)).toEqual([]);
    // One Tim names in Olga's own document opens nothing of hers, and what the team shares shows whoever names it.
    await asset("olga", "Knowledge/assets/logo.png");
    await write("olga", "Three pictures", "Knowledge/Three pictures.md", "zebra ![x](assets/plan.png) ![y](assets/secret.png) ![z](Knowledge/assets/logo.png)");
    await admin.schema("docs").from("documents").update({ shown_images: [refName("assets/plan.png", false)] }).eq("id", doc["Three pictures"]).throwOnError();
    expect((await paths("tim", `?doc=${doc["Three pictures"]}`)).sort()).toEqual(["Knowledge/assets/logo.png", "assets/plan.png"]);
    expect((await paths("tim", `?vault=${vault}`)).sort()).toEqual(["Knowledge/assets/logo.png", "assets/plan.png"]);
    expect((await paths("olga", `?doc=${doc["Three pictures"]}`)).sort()).toEqual(["Knowledge/assets/logo.png", "assets/plan.png", "assets/secret.png"]);
    const form = new FormData();
    form.set("file", new File(["x"], "secret.png"));
    form.set("vault_id", vault);
    form.set("path", "assets/secret.png");
    expect((await call(H.uploadAssetEndpoint, person("tim"), {}, form)).status).toBe(409);
  });

  it("tells the dream what is Knowledge there", async () => {
    const { documentsToDream } = await import("../src/server/dream-files");
    expect(titles(await documentsToDream(vault))).toEqual(["Plan", "Three pictures", "Tim shared", "With picture"]);
  });

  it("lets a member do what their access says, by every way in", async () => {
    const allow = (capability: string, as = person("olga")) => call(H.setMemberAccessEndpoint, as, { id: vault, person: ids.tim }, { capability });
    const comment = () => call(H.addCommentEndpoint, person("tim"), { id: doc.Plan }, { quote: "zebra", body: "hm" });
    const edit = (as = person) => call(H.editDocEndpoint, as("tim"), { id: doc.Plan }, { quote: "zebra", insert: "zebra" });
    const picture = async () => {
      const form = new FormData();
      form.set("file", new File(["picture"], "p.png"));
      form.set("vault_id", vault);
      form.set("path", "Knowledge/assets/p.png");
      return (await call(H.uploadAssetEndpoint, person("tim"), {}, form)).status;
    };
    expect((await allow("viewer", person("tim"))).status).toBe(403);
    expect((await allow("owner")).status).toBe(400);
    expect((await call(H.setMemberAccessEndpoint, person("olga"), { id: vault, person: ids.uma }, { capability: "viewer" })).status).toBe(404);

    expect((await allow("viewer")).status).toBe(200);
    expect((await call(H.readDocEndpoint, person("tim"), { id: doc.Plan })).body.capability).toBe("viewer");
    expect([(await edit()).status, (await edit(agent)).status, (await comment()).status]).toEqual([403, 403, 403]);
    expect((await call(H.createDocEndpoint, person("tim"), {}, { title: "Push", path: "Knowledge/Push.md", vault_id: vault })).status).toBe(403);
    expect((await call(H.createDocEndpoint, agent("tim"), {}, { title: "Push", path: "/Knowledge//Push.md", vault_id: vault })).status).toBe(403);
    expect((await move("tim", "Tim private", "Knowledge/Tim private.md")).status).toBe(403);
    expect(await picture()).toBe(403);
    // His own files in the vault are still his to write.
    expect((await move("tim", "Tim private", "Private/Tim private.md")).status).toBe(200);

    expect((await allow("commenter")).status).toBe(200);
    expect([(await edit()).status, (await comment()).status]).toEqual([403, 201]);
    expect((await call(H.vaultPeopleEndpoint, person("tim"), { id: vault })).body.people).toMatchObject([{ capability: "owner" }, { id: ids.tim, role: "member", capability: "commenter" }]);

    expect((await allow("editor")).status).toBe(200);
    expect((await edit()).status).toBe(200);
  });

  it("is not opened up by someone one document was shared with", async () => {
    await admin.schema("docs").from("members").insert({ doc_id: doc.Diary, user_id: ids.uma, capability: "editor" }).throwOnError();
    expect((await move("uma", "Diary", "Knowledge/Diary.md")).status).toBe(403);
    expect((await move("uma", "Diary", "Private/My diary.md")).status).toBe(200);
    expect((await reach("tim")).opened).not.toContain("Diary");
    await admin.schema("docs").from("members").delete().eq("doc_id", doc.Diary).throwOnError();
  });

  it("closes to someone who leaves, whose private files go with them", async () => {
    expect((await call(H.removePersonEndpoint, person("olga"), { id: vault, person: ids.olga })).status).toBe(400);
    expect((await call(H.makePersonalEndpoint, person("olga"), { id: vault }, {})).status).toBe(409);
    const image = (path: string) => admin.schema("docs").from("assets").insert({ vault_id: vault, owner_id: ids.tim, path, sha256: path, size_bytes: 1 }).throwOnError();
    await image("assets/tim-private.png");
    await image("assets/tim-shared.png");
    await image("Knowledge/assets/tim-logo.png");
    await write("tim", "Tim picture", "Knowledge/Tim picture.md", "zebra ![x](assets/tim-shared.png)");
    await admin.schema("docs").from("members").insert({ doc_id: doc["Tim picture"], user_id: ids.uma, capability: "viewer" }).throwOnError();
    const left = await call(H.removePersonEndpoint, person("olga"), { id: vault, person: ids.tim });
    expect(left.status).toBe(200);
    // Olga hears which files Tim had opened to someone else.
    expect(left.body.still_shared).toEqual([{ id: doc["Tim picture"], title: "Tim picture" }]);
    const images = async (who: Who, query: string) => (await call(H.listAssetsEndpoint, person(who), {}, undefined, `${query}&urls=0`)).body.assets.map((a: { path: string }) => a.path);
    expect(await images("olga", `?doc=${doc["Tim picture"]}`)).toEqual(["assets/tim-shared.png"]);
    // What only Tim could see is gone from the vault, and none of its rows is his:
    // an account with images to its name cannot be deleted.
    expect((await images("olga", `?vault=${vault}`)).sort()).toEqual(["Knowledge/assets/logo.png", "Knowledge/assets/tim-logo.png", "assets/plan.png", "assets/secret.png", "assets/tim-shared.png"]);
    const { data: his } = await admin.schema("docs").from("assets").select("path").eq("vault_id", vault).eq("owner_id", ids.tim).throwOnError();
    expect(his).toEqual([]);
    const home = (await call(H.listVaultsEndpoint, person("tim"))).body.vaults[0].id;
    expect((await images("tim", `?vault=${home}`)).sort()).toEqual(["Knowledge/assets/tim-logo.png", "assets/tim-private.png", "assets/tim-shared.png"]);
    expect((await call(H.readVaultEndpoint, person("tim"), { id: vault })).status).toBe(403);
    expect((await call(H.acceptInviteEndpoint, person("tim"), {}, { token: link })).status).toBe(404);
    expect((await reach("tim")).opened).toEqual(["Guess", "Tim loose", "Tim private"]);
    expect((await reach("tim")).list).toEqual([]);
    expect((await call(H.listVaultsEndpoint, person("tim"))).body.vaults).toMatchObject([{ name: "My Vault", role: "owner", kind: "personal" }]);
    expect((await reach("olga")).opened).toEqual(["Diary", "Plan", "Rates", "Three pictures", "Tim picture", "Tim shared", "With picture"]);
    expect((await call(H.makePersonalEndpoint, person("olga"), { id: vault }, {})).status).toBe(200);
    expect((await call(H.readVaultEndpoint, person("olga"), { id: vault })).body.vault.kind).toBe("personal");
  });
});
