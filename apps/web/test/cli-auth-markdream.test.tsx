// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://markbase.so/cli-auth"}
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Connecting the markdream command: its page says what it will do, and the key
// it gets is an editor's, whatever the form that comes back says.

const createApiKey = vi.fn(async (_: object) => ({ token: "mk_new" }));
vi.mock("@/lib/supabase/server", () => ({ getCurrentUser: async () => ({ id: "u1", email: "ada@example.com" }) }));
vi.mock("@markbase/server/api-keys", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@markbase/server/api-keys")>()),
  createApiKey: (o: object) => createApiKey(o),
}));
vi.mock("@markbase/server/analytics/funnel/events-store", () => ({ recordFunnelEvent: async () => {} }));
vi.mock("@/lib/funnels", () => ({}));

const { default: CliAuthPage } = await import("../src/app/cli-auth/page");
const { POST } = await import("../src/app/cli-auth/approve/route");

const CALLBACK = "http://127.0.0.1:50123";
const page = async (query: Record<string, string>) => render(await CliAuthPage({ searchParams: Promise.resolve({ callback: CALLBACK, state: "s", confirm: "1", ...query }) })).container;
/** Send the page's own form, as a browser would. */
const approve = async (page: HTMLElement, more: Record<string, string> = {}) => {
  const form = new URLSearchParams([...page.querySelectorAll<HTMLInputElement>("form input[type=hidden]")].map((i) => [i.name, i.value]));
  for (const [name, value] of Object.entries(more)) form.set(name, value);
  return POST(new Request("https://markbase.so/cli-auth/approve", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: form.toString() }));
};

beforeEach(() => createApiKey.mockClear());
afterEach(() => cleanup());

describe("connecting markdream", () => {
  it("says whose vaults it reads, and has nothing to pick", async () => {
    const shown = await page({ app: "markdream" });
    expect(shown.querySelector("h1")!.textContent).toBe("Connect markdream");
    expect(shown.textContent).toContain("will read the vaults of ada@example.com that you run it on");
    expect(shown.textContent).not.toContain("Claude Code wasn");
    expect(shown.querySelector("form button")!.textContent).toBe("Connect");
    expect(shown.querySelectorAll("select, input:not([type=hidden])")).toHaveLength(0);
  });

  it("gets an editor's key with its name, inert until it has arrived, and no session", async () => {
    const answer = await approve(await page({ app: "markdream" }), { capability: "owner" });
    expect(createApiKey).toHaveBeenCalledWith(expect.objectContaining({ ownerId: "u1", capability: "editor", requiresConfirmation: true, name: expect.stringMatching(/^markdream · /) }));
    const to = new URL(answer.headers.get("location")!);
    expect([to.origin, Object.fromEntries(to.searchParams)]).toEqual([CALLBACK, { key: "mk_new", state: "s" }]);
  });

  it("leaves the markbase CLI's page as it was", async () => {
    const shown = await page({});
    expect(shown.querySelector("h1")!.textContent).toBe("Connect the markbase CLI");
    await approve(shown, { capability: "viewer" });
    expect(createApiKey).toHaveBeenCalledWith(expect.objectContaining({ capability: "viewer", name: expect.stringMatching(/^markbase CLI · /) }));
  });
});
