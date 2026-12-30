import { expect, it } from "vitest";
import { COMMUNITY_LINKS } from "../src/community";

it("each place to find us is there once, with a secure address", () => {
  expect(COMMUNITY_LINKS.map((l) => l.id).sort()).toEqual(["discord", "github", "reddit", "x"]);
  for (const { href } of COMMUNITY_LINKS) expect(href).toMatch(/^https:\/\//);
});
