import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setFailureReporter } from "@markbase/shared/failure";

/** The most one run may spend, as the database has it. */
let limit: number | null = null;
vi.mock("../src/server/dream-limit", () => ({ runLimit: async () => limit }));
const { dreamPrice, markdream, markdreamConfigured, mostForRun } = await import("../src/server/markdream");

// What starting a run asks Markdream for: its fixed steps, or an agent with a
// limit on what it may spend.

const sent = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ id: "r" }, { status: 202 }));
beforeEach(() => {
  vi.stubGlobal("fetch", sent.mockClear());
  vi.stubEnv("MARKDREAM_URL", "http://markdream");
  vi.stubEnv("MARKDREAM_API_KEY", "k");
  set({});
  limit = null;
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
const right = { CREDIT: "6", RATE: "3", LIVE_SINCE: "2027-01-31", DAILY_LIMIT: "" };
/** The settings, right but for these. */
const set = (over: Partial<typeof right>) => {
  for (const [name, value] of Object.entries({ ...right, ...over })) vi.stubEnv(`MARKDREAM_${name}`, value);
};
const start = (most?: number) => markdream.start("v", { url: "http://here", key: "s" }, null, most);

it.each([
  [null, undefined],
  [3, { limit: 3 }],
])("asks for an agent when it is given a limit (%j)", async (dollars, agent) => {
  limit = dollars;
  await start();
  const body = JSON.parse(sent.mock.calls[0][1].body as string);
  expect(body.agent).toEqual(agent);
  expect(body.source).toEqual({ url: "http://here", key: "s" });
});

it.each([
  [null, 0.4, { limit: 0.4 }],
  [3, 0.4, { agent: { limit: 0.4 } }],
  [3, 4, { agent: { limit: 3 } }],
])("spends no more than the owner has left (%j, %d)", async (agentLimit, most, asked) => {
  limit = agentLimit;
  await start(most);
  const { agent, limit: dollars } = JSON.parse(sent.mock.calls[0][1].body as string);
  expect({ agent, limit: dollars }).toEqual({ agent: undefined, limit: undefined, ...asked });
});

it("reads the credit an account gets, the rate and the day, and the most a run may cost", async () => {
  expect(dreamPrice()).toEqual({ credit: 6, rate: 3, daily: 5, since: new Date("2027-01-31") });
  set({ CREDIT: "0", DAILY_LIMIT: "20", LIVE_SINCE: "2027-01-31T17:30:00Z" });
  expect(dreamPrice()).toEqual({ credit: 0, rate: 3, daily: 20, since: new Date("2027-01-31T17:30:00Z") });
  set({});
  expect(await mostForRun()).toBe(2);
  limit = 1.5;
  expect(await mostForRun()).toBe(1.5);
});

it.each<[Partial<typeof right>, string]>([
  [{ CREDIT: "" }, "MARKDREAM_CREDIT is missing"],
  [{ CREDIT: "-1" }, "MARKDREAM_CREDIT is not valid"],
  [{ RATE: "" }, "MARKDREAM_RATE is missing"],
  [{ RATE: "0" }, "MARKDREAM_RATE is not valid"],
  [{ LIVE_SINCE: "" }, "MARKDREAM_LIVE_SINCE is missing"],
  [{ LIVE_SINCE: "soon" }, "MARKDREAM_LIVE_SINCE is not valid"],
  [{ LIVE_SINCE: "5" }, "MARKDREAM_LIVE_SINCE is not valid"],
  [{ LIVE_SINCE: "2027-13-31" }, "MARKDREAM_LIVE_SINCE is not valid"],
  [{ DAILY_LIMIT: "lots" }, "MARKDREAM_DAILY_LIMIT is not valid"],
])("has no dreams with %j, and the log says so once", async (over, says) => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const reported = vi.fn();
  setFailureReporter(reported);
  try {
    expect(markdreamConfigured()).toBe(true);
    set(over);
    expect([markdreamConfigured(), markdreamConfigured()]).toEqual([false, false]);
    expect(reported).toHaveBeenCalledTimes(1);
    expect(String(reported.mock.calls[0][1])).toContain(says);
    expect(dreamPrice).toThrow(says);
    await expect(start()).rejects.toThrow("Markdream is not set up");
    expect(sent).not.toHaveBeenCalled();
  } finally {
    setFailureReporter(null);
    log.mockRestore();
  }
});
