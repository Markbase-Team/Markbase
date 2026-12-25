import { describe, expect, it } from "vitest";
import config from "../../vitest.config";
import { ACCOUNT_ENDPOINTS, AGENT_ENDPOINTS } from "../../src/docs/endpoints";

describe("the connect-modal endpoint", () => {
  it("is registered for the app, and kept from agents", () => {
    const entry = ACCOUNT_ENDPOINTS.find((e) => e.id === "me_markConnectModalSeen");
    expect(entry).toMatchObject({ method: "POST", path: "/me/connect-modal", scope: "write", humanOnly: true });
    expect((entry?.why ?? "").length).toBeGreaterThanOrEqual(20);
    expect(AGENT_ENDPOINTS.some((e) => e.id === "me_markConnectModalSeen")).toBe(false);
  });
});

describe("the first-vault endpoint", () => {
  it("is registered for the app, and kept from agents", () => {
    expect(ACCOUNT_ENDPOINTS.find((e) => e.id === "me_ensureFirstVault")).toMatchObject({ method: "POST", path: "/me/first-vault", scope: "write", humanOnly: true });
    expect(AGENT_ENDPOINTS.some((e) => e.id === "me_ensureFirstVault")).toBe(false);
  });
});

describe("vitest.config.ts", () => {
  it("measures this package's source", () => {
    expect(config.test?.coverage).toMatchObject({ provider: "v8", include: ["src/**", "vitest.config.ts"] });
  });
});
