import { expect, it } from "vitest";

// A person in a vault: their access is changed and they are taken out at one
// address, and only by someone signed in.
it("answers PATCH and DELETE, and refuses both without a caller", async () => {
  const { PATCH, DELETE } = await import("@/app/api/v1/vaults/[id]/people/[person]/route");
  const at = { params: Promise.resolve({ id: "v1", person: "p1" }) };
  for (const [method, handler] of [["PATCH", PATCH], ["DELETE", DELETE]] as const) {
    const res = await handler(new Request("https://markbase.so/api/v1/vaults/v1/people/p1", { method }), at);
    expect(res.status).toBe(401);
  }
});
