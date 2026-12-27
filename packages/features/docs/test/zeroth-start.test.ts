import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { zeroth } from "../src/server/zeroth";

// What starting a run asks Zeroth for: its fixed steps, or an agent with a
// limit on what it may spend.

const sent = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ id: "r" }, { status: 202 }));
beforeEach(() => {
  vi.stubGlobal("fetch", sent.mockClear());
  vi.stubEnv("ZEROTH_URL", "http://zeroth");
  vi.stubEnv("ZEROTH_API_KEY", "k");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
const start = () => zeroth.start("v", { url: "http://here", key: "s" }, null);

it.each([
  ["", undefined],
  ["2.5", { limit: 2.5 }],
])("asks for an agent when it is given a limit (%j)", async (limit, agent) => {
  vi.stubEnv("ZEROTH_AGENT_LIMIT", limit);
  await start();
  const body = JSON.parse(sent.mock.calls[0][1].body as string);
  expect(body.agent).toEqual(agent);
  expect(body.source).toEqual({ url: "http://here", key: "s" });
});

it.each(["0", "-1", "five"])("starts nothing with a limit that is none (%s)", async (limit) => {
  vi.stubEnv("ZEROTH_AGENT_LIMIT", limit);
  await expect(async () => start()).rejects.toThrow("ZEROTH_AGENT_LIMIT");
  expect(sent).not.toHaveBeenCalled();
});
