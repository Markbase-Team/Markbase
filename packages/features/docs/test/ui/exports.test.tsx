// @vitest-environment jsdom
import "./setup";
import { describe, expect, it } from "vitest";

// The route module the docs UI asks every shell to name (ShellRoutes).

describe("the docs UI's route module", () => {
  it("loads", async () => {
    expect(await import("../../src/ui/routes")).toBeTruthy();
  });
});
