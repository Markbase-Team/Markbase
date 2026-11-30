import { describe, expect, it } from "vitest";
import config from "../vitest.config";

describe("vitest.config.ts", () => {
  it("measures this package's source for scripts/changed-coverage.mjs", () => {
    expect(config.test?.coverage).toMatchObject({ provider: "v8", include: ["src/**", "vitest.config.ts"], reporter: ["json", "text-summary"] });
  });
});
