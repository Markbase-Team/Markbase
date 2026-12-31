import { expect, it } from "vitest";
import { isVaultAccess, VAULT_ACCESS } from "../../src/docs/capability";

it("a member of a vault edits, comments or views, and is never made its owner", () => {
  expect(VAULT_ACCESS.every(isVaultAccess)).toBe(true);
  for (const no of ["owner", "Editor", "", null, undefined, 1]) expect(isVaultAccess(no)).toBe(false);
});
