// @vitest-environment jsdom
import "./setup";
import { describe, expect, it } from "vitest";

// What the docs UI hands its shells: the Connections page among its exports,
// and the route it asks every shell to name.

describe("the docs UI's exports", () => {
  it("include the Connections page and the route module", async () => {
    const ui = await import("../../src/ui/index");
    expect(ui.ConnectionsPage).toBeTypeOf("function");
    expect(await import("../../src/ui/routes")).toBeTruthy();
  });
});
