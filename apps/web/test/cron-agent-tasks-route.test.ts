import { beforeEach, expect, it, vi } from "vitest";
import vercel from "../vercel.json";

// GET /api/cron/agent-tasks: behind the cron secret, and on Vercel's schedule.

const refresh = vi.fn();
vi.mock("@markbase/docs/server", () => ({ lookAfterCalled: () => refresh() }));

const { GET } = await import("../src/app/api/cron/agent-tasks/route");
const get = (auth?: string) =>
  GET(new Request("http://x/api/cron/agent-tasks", { headers: auth ? { authorization: auth } : {} }));

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", "s3cret");
  refresh.mockReset().mockResolvedValue(2);
});

it("refuses anything but the cron secret, and everything when there is none", async () => {
  expect((await get()).status).toBe(401);
  expect((await get("Bearer wrong")).status).toBe(401);
  vi.stubEnv("CRON_SECRET", "");
  expect((await get("Bearer ")).status).toBe(401);
  expect(refresh).not.toHaveBeenCalled();
});

it("looks after the tasks and says how many changed", async () => {
  const res = await get("Bearer s3cret");
  expect([res.status, await res.json()]).toEqual([200, { changed: 2 }]);
});

it("answers a failure without its detail", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  refresh.mockRejectedValue(new Error("the list answered 404"));
  const res = await get("Bearer s3cret");
  expect(res.status).toBeGreaterThanOrEqual(500);
  expect(JSON.stringify(await res.json())).not.toContain("404");
});

it("is called by Vercel every five minutes", () => {
  expect(vercel.crons).toContainEqual({ path: "/api/cron/agent-tasks", schedule: "*/5 * * * *" });
});
