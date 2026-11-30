import { beforeEach, describe, expect, it, vi } from "vitest";
import { UPSTREAM_ANSWER } from "@markbase/shared/failure";

// GET /api/cron/sweep-vault-assets: behind the cron secret; a sweep that
// Storage refuses is answered with the shared sentence, Storage's words in
// the log.

const sweep = vi.fn();
vi.mock("@markbase/docs/server", () => ({ sweepOrphanAssets: (o: { commit: boolean }) => sweep(o) }));

const route = await import("../src/app/api/cron/sweep-vault-assets/route");

const get = (auth?: string, query = "") =>
  route.GET(new Request(`http://x/api/cron/sweep-vault-assets${query}`, { headers: auth ? { authorization: auth } : {} }));

let error: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  process.env.CRON_SECRET = "s3cret";
  sweep.mockReset();
  error = vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("GET /api/cron/sweep-vault-assets", () => {
  it("refuses anything but the cron secret", async () => {
    expect((await get()).status).toBe(401);
    expect((await get("Bearer wrong")).status).toBe(401);
    expect(sweep).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it("reports the sweep, dry or not", async () => {
    sweep.mockResolvedValueOnce({ orphans: ["a", "b"], removed: 0 });
    const res = await get("Bearer s3cret", "?dry=1");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ dryRun: true, found: 2, removed: 0, orphans: ["a", "b"] });
    expect(sweep).toHaveBeenCalledWith({ commit: false });
    error.mockRestore();
  });

  it("answers a Storage failure with the shared sentence and logs Storage's words", async () => {
    const down = new Error("StorageApiError: 500 bucket vault-assets");
    sweep.mockRejectedValueOnce(down);
    const res = await get("Bearer s3cret");
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: UPSTREAM_ANSWER, code: "upstream" });
    expect(error).toHaveBeenCalledWith("[cron sweep-vault-assets] StorageApiError: 500 bucket vault-assets", down);
    error.mockRestore();
  });
});
