import { beforeEach, describe, expect, it, vi } from "vitest";
import { UPSTREAM_ANSWER } from "@markbase/shared/failure";

// GET /api/cron/scan-vaults: behind the cron secret; it answers the scan's
// report, and a scan that could not run with the shared sentence, the cause
// in the log.

const scan = vi.fn();
vi.mock("@markbase/docs/server", () => ({ runDocFlagsScan: () => scan() }));

const route = await import("../src/app/api/cron/scan-vaults/route");

const get = (auth?: string) => route.GET(new Request("http://x/api/cron/scan-vaults", { headers: auth ? { authorization: auth } : {} }));

let error: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  process.env.CRON_SECRET = "s3cret";
  scan.mockReset();
  error = vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("GET /api/cron/scan-vaults", () => {
  it("refuses anything but the cron secret, and everything when there is none", async () => {
    expect((await get()).status).toBe(401);
    expect((await get("Bearer wrong")).status).toBe(401);
    delete process.env.CRON_SECRET;
    expect((await get("Bearer s3cret")).status).toBe(401);
    expect(scan).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it("answers what the scan did", async () => {
    const report = { vaults: [{ vaultId: "v1", busy: false, taken: 2, processed: 2, skipped: 0, failed: 0, asked: 3 }], errors: [], left: 0 };
    scan.mockResolvedValueOnce(report);
    const res = await get("Bearer s3cret");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(report);
    error.mockRestore();
  });

  it("answers a run the model stopped, and reports why", async () => {
    const report = { vaults: [], errors: [], left: 4, modelDown: "refused" };
    scan.mockResolvedValueOnce(report);
    const res = await get("Bearer s3cret");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(report);
    expect(error.mock.calls[0][0]).toBe("[cron scan-vaults] The scan stopped: the model refused its key (OPENROUTER_API_KEY). Vaults not reached: 4.");

    scan.mockResolvedValueOnce({ ...report, modelDown: "unreachable", left: 0 });
    await get("Bearer s3cret");
    expect(error.mock.calls[1][0]).toBe("[cron scan-vaults] The scan stopped: the model could not be reached. Vaults not reached: 0.");
    error.mockRestore();
  });

  it("answers a scan that could not run with the shared sentence and logs why", async () => {
    const down = new Error("Couldn't list the vaults: connection refused");
    scan.mockRejectedValueOnce(down);
    const res = await get("Bearer s3cret");
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: UPSTREAM_ANSWER, code: "upstream" });
    expect(error).toHaveBeenCalledWith("[cron scan-vaults] Couldn't list the vaults: connection refused", down);
    error.mockRestore();
  });
});
