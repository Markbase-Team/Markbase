import { describe, expect, it } from "vitest";
import {
  MCP_INSTRUCTIONS,
  OVERVIEW_TITLES,
  instructionsWith,
  parseVaultOverviewSource,
  vaultOverview,
  type VaultOverviewSource,
} from "../../src/docs/onboarding";

// The one line that tells a starting agent which vaults and documents the
// person has: in the MCP server's instructions and from the session-start
// hook. What matters: it names vaults with their newest titles, stays short,
// says nothing for an account with no vaults, and carries no ids.

const SOURCE: VaultOverviewSource = {
  vaults: [
    { id: "v1", name: "First Vault" },
    { id: "v2", name: "Blog" },
    { id: "v3", name: "Empty" },
  ],
  documents: [
    { title: "PRD: Dark mode", vault_id: "v1" },
    { title: "Launch post", vault_id: "v2" },
    { title: "Pricing plan", vault_id: "v1" },
  ],
};

describe("vaultOverview", () => {
  it("names each vault with its newest titles, and a vault with none by name", () => {
    const line = vaultOverview(SOURCE);
    expect(line).toBe(
      'Your Markbase vaults: First Vault ("PRD: Dark mode", "Pricing plan"), Blog ("Launch post"), Empty. ' +
        "When the person mentions earlier work, look there (docs_searchDocs) before answering from memory or asking them to paste it."
    );
  });

  it("says nothing for an account with no vaults", () => {
    expect(vaultOverview({ vaults: [], documents: [] })).toBeNull();
  });

  it("names at most the newest titles it allows, so the line stays short", () => {
    const documents = Array.from({ length: OVERVIEW_TITLES + 5 }, (_, i) => ({ title: `Doc ${i}`, vault_id: "v1" }));
    const line = vaultOverview({ vaults: [{ id: "v1", name: "V" }], documents }) ?? "";
    expect(line).toContain(`"Doc ${OVERVIEW_TITLES - 1}"`);
    expect(line).not.toContain(`"Doc ${OVERVIEW_TITLES}"`);
  });

  it("cuts a very long title and folds its whitespace", () => {
    const line = vaultOverview({ vaults: [{ id: "v1", name: "V" }], documents: [{ title: `A\n${"b".repeat(200)}`, vault_id: "v1" }] }) ?? "";
    expect(line).toMatch(/"A b{77}…"/);
  });

  it("leaves out documents with no vault or no title, and never names an id", () => {
    const line =
      vaultOverview({
        vaults: [{ id: "v1", name: "V" }],
        documents: [
          { title: "Shared with me", vault_id: null },
          { title: "  ", vault_id: "v1" },
        ],
      }) ?? "";
    expect(line).toContain("Your Markbase vaults: V.");
    expect(line).not.toContain("Shared with me");
    expect(line).not.toContain("v1");
  });
});

describe("parseVaultOverviewSource", () => {
  it("reads docs_getStarted's answer, keeping only well-formed entries", () => {
    expect(
      parseVaultOverviewSource({
        vaults: [{ id: "v1", name: "V" }, { id: 2, name: "bad" }, "nope"],
        documents: [{ title: "T", vault_id: "v1" }, { title: "No vault", vault_id: null }, { title: 3 }],
        suggestions: [],
      })
    ).toEqual({
      vaults: [{ id: "v1", name: "V" }],
      documents: [
        { title: "T", vault_id: "v1" },
        { title: "No vault", vault_id: null },
      ],
    });
  });

  it("is null for anything that is not that answer", () => {
    expect(parseVaultOverviewSource(null)).toBeNull();
    expect(parseVaultOverviewSource(undefined)).toBeNull();
    expect(parseVaultOverviewSource({ vaults: [] })).toBeNull();
    expect(parseVaultOverviewSource({ error: "Unauthorized" })).toBeNull();
  });
});

describe("instructionsWith", () => {
  it("adds the overview after the instructions, or leaves them as they are", () => {
    expect(instructionsWith("Your Markbase vaults: V.")).toBe(`${MCP_INSTRUCTIONS} Your Markbase vaults: V.`);
    expect(instructionsWith(null)).toBe(MCP_INSTRUCTIONS);
  });
});
