import { beforeEach, expect, it, vi } from "vitest";
import vercel from "../vercel.json";

// GET /api/cron/dreams: behind the cron secret, and on Vercel's schedule.

const save = vi.fn();
const start = vi.fn();
const forget = vi.fn();
vi.mock("@markbase/docs/server", () => ({ forgetOldSearches: () => forget(), saveEndedDreams: (until: number) => save(until), startDueDreams: (url: string, until: number) => start(url, until) }));
vi.mock("@markbase/docs/handlers", () => ({ dreamSourceUrl: () => "https://here/api/v1/dream" }));

const { GET } = await import("../src/app/api/cron/dreams/route");
const get = (auth?: string) => GET(new Request("http://x/api/cron/dreams", { headers: auth ? { authorization: auth } : {} }));

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", "s3cret");
  save.mockReset().mockResolvedValue({ saved: 1, going: 2, failed: 0 });
  forget.mockReset().mockResolvedValue(undefined);
  start.mockReset().mockResolvedValue({ started: 3, failed: 0 });
});

it("refuses anything but the cron secret, and everything when there is none", async () => {
  expect((await get()).status).toBe(401);
  expect((await get("Bearer wrong")).status).toBe(401);
  vi.stubEnv("CRON_SECRET", "");
  expect((await get("Bearer ")).status).toBe(401);
  expect(forget).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
  expect(start).not.toHaveBeenCalled();
});

it("saves what has ended, then starts what is due", async () => {
  const res = await get("Bearer s3cret");
  expect([res.status, await res.json()]).toEqual([200, { ended: { saved: 1, going: 2, failed: 0 }, due: { started: 3, failed: 0 } }]);
  expect(start).toHaveBeenCalledWith("https://here/api/v1/dream", expect.any(Number));
  expect(save.mock.invocationCallOrder[0]).toBeLessThan(start.mock.invocationCallOrder[0]);
});

it("deletes old searches, and goes on when it cannot", async () => {
  forget.mockRejectedValue(new Error("no database"));
  expect((await get("Bearer s3cret")).status).toBe(200);
  expect(forget).toHaveBeenCalledOnce();
  expect(save).toHaveBeenCalledOnce();
});

it("is called by Vercel every ten minutes", () => {
  expect(vercel.crons).toContainEqual({ path: "/api/cron/dreams", schedule: "*/10 * * * *" });
});
