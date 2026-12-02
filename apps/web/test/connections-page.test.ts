import { beforeEach, describe, expect, it, vi } from "vitest";

// /dashboard/connections: behind the `connections` flag. The user, the flag
// and the page component are faked; what is checked is who gets the page.

let user: { id: string } | null = { id: "u1" };
let on = true;
const notFound = vi.fn(() => {
  throw new Error("NEXT_NOT_FOUND");
});

vi.mock("next/navigation", () => ({ notFound: () => notFound() }));
vi.mock("@/lib/supabase/server", () => ({ getCurrentUser: async () => user }));
vi.mock("@markbase/server/flags", () => ({ flagOn: async () => on }));
vi.mock("@markbase/docs/ui", () => ({ ConnectionsPage: () => null }));

const { default: Page, metadata } = await import("../src/app/dashboard/connections/page");

beforeEach(() => {
  user = { id: "u1" };
  on = true;
  notFound.mockClear();
});

describe("the Connections page", () => {
  it("renders for someone the flag is on for", async () => {
    const el = await Page();
    expect(el.type).toBeTypeOf("function");
    expect(metadata.title).toBe("Connections");
  });

  it("is not there for someone the flag is off for", async () => {
    on = false;
    await expect(Page()).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("is not there for nobody", async () => {
    user = null;
    await expect(Page()).rejects.toThrow("NEXT_NOT_FOUND");
  });
});
