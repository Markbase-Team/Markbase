import { describe, it, expect, vi, beforeEach } from "vitest";
import { CALLER_HEADER, serializeCaller } from "@markbase/shared/auth";
import { UNEXPECTED_ANSWER } from "@markbase/shared/failure";

// The secrets routes when the store fails: a name already taken is the
// caller's to know (409, in the route's own words); anything else is the
// server's, and its words, which may carry a value, go to the log alone.

const store = { createSecret: vi.fn(), updateSecret: vi.fn(), revealSecret: vi.fn() };
vi.mock("../src/server", () => ({
  createSecret: (input: object) => store.createSecret(input),
  updateSecret: (...args: [string, object, string]) => store.updateSecret(...args),
  revealSecret: (...args: [string, string]) => store.revealSecret(...args),
  listSecrets: vi.fn(),
  deleteSecret: vi.fn(),
  isSecretsConfigured: () => true,
}));
vi.mock("@markbase/server/db/tickets", () => ({ getProject: vi.fn(async () => ({ id: "p1", slug: "p" })) }));

const secrets = await import("../src/app/api/admin/secrets/route");
const secret = await import("../src/app/api/admin/secrets/[id]/route");
const reveal = await import("../src/app/api/admin/secrets/[id]/reveal/route");

const caller = { [CALLER_HEADER]: serializeCaller({ via: "session", ownerId: "u1", email: null }) };
const post = (body: object) =>
  new Request("http://x/api/admin/secrets", { method: "POST", headers: caller, body: JSON.stringify(body) });
const patch = (body: object) =>
  new Request("http://x/api/admin/secrets/s1", { method: "PATCH", headers: caller, body: JSON.stringify(body) });
const params = { params: Promise.resolve({ id: "s1" }) };
const TAKEN = new Error('duplicate key value violates unique constraint "secrets_project_name_key"');
const DOWN = new Error("could not decrypt: key 7f3a… does not match");

let error: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  for (const fn of Object.values(store)) fn.mockReset();
});

describe("POST /api/admin/secrets", () => {
  it("a taken name is a 409 in the route's words", async () => {
    store.createSecret.mockRejectedValueOnce(TAKEN);
    const res = await secrets.POST(post({ project: "p", name: "n", value: "v" }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "A secret with that name already exists" });
    error.mockRestore();
  });

  it("anything else is the shared sentence, with the store's words in the log", async () => {
    store.createSecret.mockRejectedValueOnce(DOWN);
    const res = await secrets.POST(post({ project: "p", name: "n", value: "v" }));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: UNEXPECTED_ANSWER, code: "unexpected" });
    expect(error).toHaveBeenCalledWith(`[admin secrets create] ${DOWN.message}`, DOWN);
    error.mockRestore();
  });
});

describe("PATCH /api/admin/secrets/:id", () => {
  it("a taken name is a 409 in the route's words", async () => {
    store.updateSecret.mockRejectedValueOnce(TAKEN);
    const res = await secret.PATCH(patch({ name: "n" }), params);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "A secret with that name already exists" });
    error.mockRestore();
  });

  it("anything else is the shared sentence", async () => {
    store.updateSecret.mockRejectedValueOnce(DOWN);
    const res = await secret.PATCH(patch({ value: "v2" }), params);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: UNEXPECTED_ANSWER, code: "unexpected" });
    expect(error).toHaveBeenCalledWith(`[admin secrets update] ${DOWN.message}`, DOWN);
    error.mockRestore();
  });
});

describe("POST /api/admin/secrets/:id/reveal", () => {
  it("a value that cannot be decrypted is the shared sentence, never the key's words", async () => {
    store.revealSecret.mockRejectedValueOnce(DOWN);
    const res = await reveal.POST(new Request("http://x/api/admin/secrets/s1/reveal", { method: "POST", headers: caller }), params);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: UNEXPECTED_ANSWER, code: "unexpected" });
    expect(error).toHaveBeenCalledWith(`[admin secrets reveal] ${DOWN.message}`, DOWN);
    error.mockRestore();
  });
});
