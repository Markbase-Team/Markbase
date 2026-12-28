import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { dreamPrice, markdream } from "../src/server/markdream";

// What starting a run asks Markdream for: its fixed steps, or an agent with a
// limit on what it may spend.

const sent = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ id: "r" }, { status: 202 }));
beforeEach(() => {
  vi.stubGlobal("fetch", sent.mockClear());
  vi.stubEnv("MARKDREAM_URL", "http://markdream");
  vi.stubEnv("MARKDREAM_API_KEY", "k");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
const start = (most?: number) => markdream.start("v", { url: "http://here", key: "s" }, null, most);

it.each([
  ["", undefined],
  ["3", { limit: 3 }],
])("asks for an agent when it is given a limit (%j)", async (limit, agent) => {
  vi.stubEnv("MARKDREAM_AGENT_LIMIT", limit);
  await start();
  const body = JSON.parse(sent.mock.calls[0][1].body as string);
  expect(body.agent).toEqual(agent);
  expect(body.source).toEqual({ url: "http://here", key: "s" });
});

it.each([
  ["", 0.4, { limit: 0.4 }],
  ["3", 0.4, { agent: { limit: 0.4 } }],
  ["3", 4, { agent: { limit: 3 } }],
])("spends no more than the owner has left (%j, %d)", async (agentLimit, most, asked) => {
  vi.stubEnv("MARKDREAM_AGENT_LIMIT", agentLimit);
  await start(most);
  const { agent, limit } = JSON.parse(sent.mock.calls[0][1].body as string);
  expect({ agent, limit }).toEqual({ agent: undefined, limit: undefined, ...asked });
});

it("reads the credit an account gets and the rate, and refuses one that is none", () => {
  const set = (given: Record<string, string>) => {
    for (const name of ["CREDIT", "RATE", "DAILY_LIMIT", "LIVE_SINCE", "AGENT_LIMIT"]) vi.stubEnv(`MARKDREAM_${name}`, given[name] ?? "");
  };
  set({});
  expect(dreamPrice()).toEqual({ credit: 1, rate: 1, daily: 5, run: 1, since: null });
  set({ CREDIT: "6", RATE: "3", DAILY_LIMIT: "20", LIVE_SINCE: "2027-01-31" });
  expect(dreamPrice()).toEqual({ credit: 6, rate: 3, daily: 20, run: 2, since: new Date("2027-01-31") });
  set({ CREDIT: "6", AGENT_LIMIT: "1.5" });
  expect(dreamPrice().run).toBe(1.5);
  set({ CREDIT: "0" });
  expect(dreamPrice().credit).toBe(0);
  for (const wrong of [{ CREDIT: "-1" } as Record<string, string>, { RATE: "0" }, { DAILY_LIMIT: "lots" }, { LIVE_SINCE: "soon" }]) {
    set(wrong);
    expect(dreamPrice).toThrow(`MARKDREAM_${Object.keys(wrong)[0]}`);
  }
});

it.each(["0", "-1", "five"])("starts nothing with a limit that is none (%s)", async (limit) => {
  vi.stubEnv("MARKDREAM_AGENT_LIMIT", limit);
  await expect(async () => start()).rejects.toThrow("MARKDREAM_AGENT_LIMIT");
  expect(sent).not.toHaveBeenCalled();
});
