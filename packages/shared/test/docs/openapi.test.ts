import { describe, expect, it } from "vitest";
import { AGENT_ENDPOINTS, ALL_ENDPOINTS, type DocEndpoint } from "../../src/docs/endpoints";
import { API_PATH_PREFIX, openApiDocument, openApiPath, type OpenApiAddresses } from "../../src/docs/openapi";

// The OpenAPI document is one more reader of the endpoint registry. Under test:
// that it lists exactly the endpoints agents may call, spells each the way
// OpenAPI does (path parameters, query for GET, a JSON body otherwise), and
// names where to sign in.

const ADDRESSES: OpenApiAddresses = {
  serverUrl: "https://markbase.test",
  authorizationUrl: "https://markbase.test/oauth/authorize",
  tokenUrl: "https://markbase.test/oauth/token",
};

const SYNTHETIC: readonly DocEndpoint[] = [
  {
    id: "t_list",
    method: "GET",
    path: "/things",
    capability: null,
    scope: "read",
    summary: "List things",
  },
  {
    id: "t_search",
    method: "GET",
    path: "/things/search",
    capability: null,
    scope: "read",
    params: [
      { name: "q", type: "string", required: true, description: "What to look for." },
      { name: "limit", type: "number" },
    ],
    summary: "Search things",
    skill: { whenToUse: "When looking for a thing.", input: "?q=", output: "{ hits }" },
  },
  {
    id: "t_create",
    method: "POST",
    path: "/things",
    capability: null,
    scope: "write",
    params: [
      { name: "title", type: "string", required: true },
      { name: "draft", type: "boolean", description: "Keep it unpublished." },
      { name: "meta", type: "json" },
    ],
    summary: "Create a thing",
  },
  {
    id: "t_touch",
    method: "POST",
    path: "/things/:id/touch",
    capability: "editor",
    scope: "write",
    params: [{ name: "note", type: "string" }],
    summary: "Touch a thing",
  },
  {
    id: "t_delete",
    method: "DELETE",
    path: "/things/:id",
    capability: "owner",
    scope: "write",
    summary: "Delete a thing",
    destructive: true,
  },
  {
    id: "t_secret",
    method: "GET",
    path: "/things/secret",
    capability: null,
    scope: "read",
    summary: "Not for agents",
    humanOnly: true,
    why: "The app's own screens read this; nothing an agent acts on.",
  },
];

describe("openApiPath", () => {
  it("spells :name parameters in braces", () => {
    expect(openApiPath("/docs/:id/tabs/:tabId")).toBe("/docs/{id}/tabs/{tabId}");
    expect(openApiPath("/docs")).toBe("/docs");
  });
});

describe("openApiDocument", () => {
  const doc = openApiDocument(ADDRESSES, SYNTHETIC);

  it("is OpenAPI 3.1 served under the API prefix at the given origin", () => {
    expect(doc.openapi).toBe("3.1.0");
    expect(doc.info).toMatchObject({ title: "Markbase API", version: "1" });
    expect(doc.servers).toEqual([{ url: `https://markbase.test${API_PATH_PREFIX}` }]);
    expect(API_PATH_PREFIX).toBe("/api/v1");
  });

  it("leaves out what is humanOnly and groups methods under one path", () => {
    expect(Object.keys(doc.paths).sort()).toEqual(["/things", "/things/search", "/things/{id}", "/things/{id}/touch"]);
    expect(Object.keys(doc.paths["/things"])).toEqual(["get", "post"]);
    expect(JSON.stringify(doc)).not.toContain("t_secret");
  });

  it("a GET takes its params as query parameters, and path params first", () => {
    const list = doc.paths["/things"].get!;
    expect(list).toMatchObject({ operationId: "t_list", summary: "List things", tags: ["read"], "x-scope": "read" });
    expect(list.parameters).toBeUndefined();
    expect(list.requestBody).toBeUndefined();
    expect(list.description).toBeUndefined();
    expect(list["x-destructive"]).toBeUndefined();
    expect(list.security).toEqual([{ apiKey: ["read"] }, { oauth2: ["read"] }]);
    expect(Object.keys(list.responses)).toEqual(["200", "401", "403"]);

    const search = doc.paths["/things/search"].get!;
    expect(search.parameters).toEqual([
      { name: "q", in: "query", required: true, description: "What to look for.", schema: { type: "string", description: "What to look for." } },
      { name: "limit", in: "query", required: false, schema: { type: "number" } },
    ]);
    expect(search.description).toBe("When looking for a thing.\n\nReturns: { hits }");
  });

  it("another method takes its params as a JSON body, required when any field is", () => {
    const create = doc.paths["/things"].post!;
    expect(create.parameters).toBeUndefined();
    expect(create.requestBody).toEqual({
      required: true,
      content: {
        "application/json": {
          schema: {
            type: "object",
            properties: {
              title: { type: "string" },
              draft: { type: "boolean", description: "Keep it unpublished." },
              meta: { type: "object" },
            },
            required: ["title"],
          },
        },
      },
    });

    const touch = doc.paths["/things/{id}/touch"].post!;
    expect(touch.parameters).toEqual([{ name: "id", in: "path", required: true, schema: { type: "string" } }]);
    expect(touch.requestBody).toEqual({
      required: false,
      content: { "application/json": { schema: { type: "object", properties: { note: { type: "string" } } } } },
    });
  });

  it("a DELETE with no params has path parameters only, and says it is destructive", () => {
    const del = doc.paths["/things/{id}"].delete!;
    expect(del.parameters).toEqual([{ name: "id", in: "path", required: true, schema: { type: "string" } }]);
    expect(del.requestBody).toBeUndefined();
    expect(del["x-destructive"]).toBe(true);
    expect(del.tags).toEqual(["write"]);
  });

  it("declares a bearer API key and OAuth at the given endpoints, with the two scopes", () => {
    expect(doc.components.securitySchemes.apiKey).toMatchObject({ type: "http", scheme: "bearer" });
    expect(doc.components.securitySchemes.oauth2.flows.authorizationCode).toMatchObject({
      authorizationUrl: "https://markbase.test/oauth/authorize",
      tokenUrl: "https://markbase.test/oauth/token",
    });
    expect(Object.keys(doc.components.securitySchemes.oauth2.flows.authorizationCode.scopes)).toEqual(["read", "write"]);
    expect(doc.tags.map((t) => t.name)).toEqual(["read", "write"]);
  });
});

describe("the registry's document", () => {
  const doc = openApiDocument(ADDRESSES);

  it("has one operation per endpoint agents may call, under its id, and nothing else", () => {
    const ids = Object.values(doc.paths)
      .flatMap((item) => Object.values(item))
      .map((op) => op.operationId)
      .sort();
    expect(ids).toEqual(AGENT_ENDPOINTS.map((e) => e.id).sort());
    for (const e of ALL_ENDPOINTS.filter((x) => x.humanOnly)) expect(ids).not.toContain(e.id);
  });

  it("puts every endpoint at its path and method", () => {
    for (const e of AGENT_ENDPOINTS) {
      const op = doc.paths[openApiPath(e.path)][e.method.toLowerCase() as Lowercase<typeof e.method>];
      expect(op?.operationId, `${e.method} ${e.path}`).toBe(e.id);
      expect(op?.summary).toBe(e.summary);
    }
  });
});
