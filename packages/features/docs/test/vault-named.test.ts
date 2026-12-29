import { beforeEach, describe, expect, it, vi } from "vitest";

// A vault a caller names: by its id, as the apps do, or by what it is called,
// as people and agents do. A name sent to the database is an error there, which
// an agent reads as Markbase being broken.

const WORK = "a0000000-0000-4000-8000-000000000001";
const TEAM = "b0000000-0000-4000-8000-000000000001";
const listVaultsForUser = vi.fn(async (_user: string) => [{ id: WORK, name: "Work Notes" }]);
const listTeamVaultsOfOthers = vi.fn(async (_user: string) => [{ id: TEAM, name: "Team" }]);
vi.mock("../src/server/vaults", async (original) => ({
  ...(await original<typeof import("../src/server/vaults")>()),
  listVaultsForUser: (user: string) => listVaultsForUser(user),
  listTeamVaultsOfOthers: (user: string) => listTeamVaultsOfOthers(user),
}));

import { withVaultId } from "../src/handlers/vault-named";

const ask = async (path: string, search: string, id = "") => {
  const got = await withVaultId(path, { req: new Request(`https://markbase.so/api/v1/x${search}`, { headers: { "x-kept": "yes" } }), params: { id } }, "u1");
  if ("error" in got) return { status: got.error.status, said: (await got.error.json()).error as string };
  return { vault: new URL(got.req.url).searchParams.get("vault"), q: new URL(got.req.url).searchParams.get("q"), id: got.params.id, kept: got.req.headers.get("x-kept") };
};

beforeEach(() => void vi.clearAllMocks());

describe("a vault a caller names", () => {
  it("is found by its name, in any case, their own or their team's", async () => {
    expect(await ask("/docs/search", "?q=a%20b&vault=work%20notes")).toEqual({ vault: WORK, q: "a b", id: "", kept: "yes" });
    expect(await ask("/vaults/:id/pages", "", "team")).toMatchObject({ id: TEAM });
  });

  it("is taken as it is by its id, with nothing looked up", async () => {
    expect(await ask("/docs", `?vault=${TEAM}`)).toMatchObject({ vault: TEAM });
    expect(await ask("/vaults/:id", "", TEAM)).toMatchObject({ id: TEAM });
    expect(await ask("/docs", "")).toMatchObject({ vault: null });
    expect(listVaultsForUser).not.toHaveBeenCalled();
  });

  it("is refused in words when there is none, or more than one", async () => {
    expect(await ask("/docs", "?vault=Stocks")).toEqual({ status: 404, said: expect.stringMatching(/no vault called "Stocks".*docs_listVaults/) });
    listVaultsForUser.mockResolvedValue([{ id: WORK, name: "Team" }]);
    expect(await ask("/vaults/:id", "", "Team")).toEqual({ status: 409, said: expect.stringContaining(`${WORK}, ${TEAM}`) });
  });
});
