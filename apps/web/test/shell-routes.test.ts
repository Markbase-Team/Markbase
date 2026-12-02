import { describe, expect, it, vi } from "vitest";

// The web's names for the pages features link to.

vi.mock("@/generated/feature-slots", () => ({}));
const { shellRoutes } = await import("../src/lib/shell-routes");

describe("shellRoutes.connections", () => {
  it("is the Connections page, for one vault or the one the person is in", () => {
    expect(shellRoutes.connections()).toBe("/dashboard/connections");
    expect(shellRoutes.connections("v 1")).toBe("/dashboard/connections?vault=v%201");
  });
});

describe("shellRoutes.documents", () => {
  it("is the documents surface, on one vault or the one the person was last in", () => {
    expect(shellRoutes.documents()).toBe("/dashboard/documents");
    expect(shellRoutes.documents("v 1")).toBe("/dashboard/documents?vault=v%201");
  });
});
