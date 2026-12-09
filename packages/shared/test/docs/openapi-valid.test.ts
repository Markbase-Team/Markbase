import { describe, expect, it } from "vitest";
import { Validator } from "@seriousme/openapi-schema-validator";
import { openApiDocument } from "../../src/docs/openapi";

// The document is what the tool aggregators read, so it must be an OpenAPI
// 3.1 document by the specification's own schema, not only by our tests.
describe("the OpenAPI document", () => {
  it("validates against the OpenAPI 3.1 schema", async () => {
    const doc = openApiDocument({
      serverUrl: "https://markbase.test",
      authorizationUrl: "https://markbase.test/oauth/authorize",
      tokenUrl: "https://markbase.test/oauth/token",
    });
    const result = await new Validator().validate(JSON.parse(JSON.stringify(doc)));
    expect(result.errors, JSON.stringify(result.errors, null, 2)).toBeUndefined();
    expect(result.valid).toBe(true);
  });
});
