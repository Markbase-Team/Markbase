import { beforeEach, describe, expect, it, vi } from "vitest";
import { CALLER_HEADER, serializeCaller, type Caller } from "@markbase/shared/auth";

// What a member of a team's vault may do with what it shares: chosen with the
// invite, changed by the owner, and asked wherever a file could be put where
// the team reads it. The database is a fake that answers each table's rows.

type Row = Record<string, string | null>;
let tables: Record<string, Row[]> = {};
const wrote: { table: string; what: string; row: Row }[] = [];
let down = false;
function query(table: string) {
  const answer = () => ({ data: tables[table] ?? [], error: down ? new Error("no database") : null });
  const one = async () => ({ ...answer(), data: answer().data[0] ?? null });
  const q: object = new Proxy({}, {
    get: (_t, name) => {
      if (name === "then") return (done: (a: object) => void) => done(answer());
      if (name === "maybeSingle" || name === "single") return () => Object.assign(one(), { throwOnError: one });
      return (row: Row) => {
        if (name === "insert" || name === "update") wrote.push({ table, what: name, row });
        return q;
      };
    },
  });
  return q;
}
vi.mock("@markbase/server/supabase", () => ({ supabase: { schema: () => ({ from: query }), auth: { admin: { getUserById: async () => ({ data: { user: null } }) } } } }));
vi.mock("@markbase/server/signup-domains", () => ({ isRefusedEmail: async () => false }));

const { mayPlace, mayShareIn, roleInVault, isInVault } = await import("../src/server/vaults");
const { describeVaultPeople, listVaultPeople } = await import("../src/server/vault-team");
const { inviteToVaultEndpoint, setMemberAccessEndpoint } = await import("../src/handlers/vault-team");
const { createDocEndpoint, renameDocEndpoint, EDITORS_SHARE } = await import("../src/handlers/documents");
const { uploadAssetEndpoint, finishAssetUploadEndpoint } = await import("../src/handlers/assets");
const { savePageEndpoint } = await import("../src/handlers/dream-runs");

const V = "5b0f6c1e-3d1b-4a53-9a55-0c5c1f0e7a11";
const VAULT = { id: V, name: "Work", owner_id: "olga", kind: "team" } as const;
type Handler = { handle: (req: Request, params: Record<string, string>) => Promise<Response> };
async function call(handler: Handler, who: string, params: Record<string, string>, body: object | FormData) {
  const form = body instanceof FormData;
  const res = await handler.handle(
    new Request("https://markbase.so/api/v1/x", {
      method: "POST",
      headers: { [CALLER_HEADER]: serializeCaller({ via: "session", ownerId: who, email: `${who}@example.com` } as Caller), ...(form ? {} : { "content-type": "application/json" }) },
      body: form ? body : JSON.stringify(body),
    }),
    params
  );
  return { status: res.status, body: (await res.json()) as { error?: string; invite?: { capability: string } } };
}
const tim = (capability: string) => (tables.vault_members = [{ user_id: "tim", capability }]);
const refused = { status: 403, body: { error: EDITORS_SHARE } };

beforeEach(() => {
  tables = { vaults: [VAULT as object as Row] };
  wrote.length = 0;
  down = false;
});

describe("who may share in a vault", () => {
  it("is its owner and its editors", async () => {
    expect(await mayShareIn(VAULT as never, "olga")).toBe(true);
    for (const [capability, may] of [["editor", true], ["commenter", false], ["viewer", false]] as const) {
      tim(capability);
      expect(await mayShareIn(VAULT as never, "tim")).toBe(may);
      expect(await roleInVault(VAULT as never, "tim")).toBe("member");
    }
    tables.vault_members = [];
    expect(await mayShareIn(VAULT as never, "uma")).toBe(false);
    expect(await isInVault(V, "uma")).toBe(false);
    expect(await roleInVault({ ...VAULT, kind: "personal" } as never, "tim")).toBeNull();
  });

  it("matters only where the team reads", async () => {
    tim("viewer");
    expect(await mayPlace(V, "Private/a.md", "tim")).toBe(true);
    expect(await mayPlace(V, null, "tim")).toBe(true);
    expect(await mayPlace(V, "/Knowledge//a.md", "tim")).toBe(false);
    tables.vaults = [{ ...VAULT, kind: "personal" } as object as Row];
    expect(await mayPlace(V, "Knowledge/a.md", "tim")).toBe(true);
  });

  it("is not guessed when the database does not answer", async () => {
    down = true;
    await expect(mayShareIn(VAULT as never, "tim")).rejects.toThrow("no database");
  });
});

describe("who is in a vault", () => {
  it("is its owner, then its members with what they may do", async () => {
    tim("viewer");
    expect(await listVaultPeople(V)).toEqual(["olga", "tim"]);
    expect(await describeVaultPeople(VAULT as never)).toMatchObject([{ id: "olga", role: "owner", capability: "owner" }, { id: "tim", role: "member", capability: "viewer" }]);
    expect(await describeVaultPeople({ ...VAULT, kind: "personal" } as never)).toMatchObject([{ id: "olga" }]);
  });
});

describe("a viewer", () => {
  beforeEach(() => void tim("viewer"));

  it("does not make a document in Knowledge", async () => {
    expect(await call(createDocEndpoint, "tim", {}, { title: "Push", path: "Knowledge/Push.md", vault_id: V })).toEqual(refused);
    expect(wrote).toEqual([]);
  });

  it("does not move their own there", async () => {
    tables.documents = [{ id: "d1", owner_id: "tim", vault_id: V, path: "Private/Mine.md", title: "Mine", content: "", tab_group_id: "g", deleted_at: null }];
    expect(await call(renameDocEndpoint, "tim", { id: "d1" }, { path: "Knowledge/Mine.md" })).toEqual(refused);
    expect(wrote).toEqual([]);
  });

  it("does not file a picture there, small or large", async () => {
    const form = new FormData();
    form.set("file", new File(["x"], "p.png"));
    form.set("vault_id", V);
    form.set("path", "Knowledge/assets/p.png");
    expect(await call(uploadAssetEndpoint, "tim", {}, form)).toEqual(refused);
    expect(await call(finishAssetUploadEndpoint, "tim", {}, { vault_id: V, upload_id: V, name: "p.png", path: "Knowledge/assets/p.png" })).toEqual(refused);
  });

  it("does not write the dream's pages", async () => {
    expect(await call(savePageEndpoint, "tim", { id: V }, { title: "T", content: "C" })).toEqual(refused);
    tim("editor");
    expect((await call(savePageEndpoint, "tim", { id: V }, {})).body.error).toBe("Give a title and content.");
  });
});

describe("the owner", () => {
  it.each([[undefined, "editor"], ["viewer", "viewer"]])("invites with access %s as %s", async (capability, given) => {
    tables.vault_invites = [{ id: "i", email: "uma@example.com", token: "t", capability: given, expires_at: "2027-01-01" }];
    const made = await call(inviteToVaultEndpoint, "olga", { id: V }, { email: "uma@example.com", capability });
    expect(made).toMatchObject({ status: 201, body: { invite: { capability: given } } });
    expect(wrote).toContainEqual({ table: "vault_invites", what: "insert", row: expect.objectContaining({ capability: given }) });
  });

  it("cannot invite someone as an owner", async () => {
    expect((await call(inviteToVaultEndpoint, "olga", { id: V }, { email: "uma@example.com", capability: "owner" })).status).toBe(400);
  });

  it("changes what a member may do", async () => {
    tim("editor");
    expect((await call(setMemberAccessEndpoint, "olga", { id: V, person: "tim" }, { capability: "viewer" })).status).toBe(200);
    expect(wrote).toEqual([{ table: "vault_members", what: "update", row: { capability: "viewer" } }]);
    expect((await call(setMemberAccessEndpoint, "olga", { id: V, person: "tim" }, { capability: "boss" })).status).toBe(400);
    expect((await call(setMemberAccessEndpoint, "tim", { id: V, person: "tim" }, { capability: "editor" })).status).toBe(403);
    tables.vault_members = [];
    expect((await call(setMemberAccessEndpoint, "olga", { id: V, person: "uma" }, { capability: "viewer" })).status).toBe(404);
  });
});
