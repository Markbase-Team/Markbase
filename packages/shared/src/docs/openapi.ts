import { pathParams, type EndpointParam, type HttpMethod, type ParamType } from "../endpoint";
import { ALL_ENDPOINTS, type DocEndpoint } from "./endpoints";

// The HTTP API as an OpenAPI 3.1 document, made from the endpoint registry.
//
// An endpoint is written once, beside its handler; this is one more reader of
// that definition, like the MCP server, the skill and the CLI. The tool
// aggregators (Zapier, Composio, Pipedream, Arcade, Klavis) and the ChatGPT
// app directory build their integration from this document, so it lists
// exactly what every agent may call: each endpoint not marked `humanOnly`, nor
// behind a flag.
//
// Pure: no server code, no Next. The web app serves it at
// /api/v1/openapi.json and supplies the addresses (apps/web).

/** Where the API lives and who signs callers in. */
export interface OpenApiAddresses {
  /** The instance's origin, e.g. https://markbase.so. */
  serverUrl: string;
  /** The OAuth authorization endpoint, from the authorization server metadata. */
  authorizationUrl: string;
  /** The OAuth token endpoint, from the authorization server metadata. */
  tokenUrl: string;
}

export interface OpenApiSchema {
  type: "string" | "number" | "boolean" | "object";
  description?: string;
}

export interface OpenApiParameter {
  name: string;
  in: "path" | "query";
  required: boolean;
  description?: string;
  schema: OpenApiSchema;
}

export interface OpenApiRequestBody {
  required: boolean;
  content: {
    "application/json": {
      schema: {
        type: "object";
        properties: { [name: string]: OpenApiSchema };
        required?: string[];
      };
    };
  };
}

export interface OpenApiOperation {
  operationId: string;
  summary: string;
  description?: string;
  tags: string[];
  "x-scope": "read" | "write";
  "x-destructive"?: boolean;
  parameters?: OpenApiParameter[];
  requestBody?: OpenApiRequestBody;
  responses: { [status: string]: { description: string } };
  security: Array<{ [scheme: string]: string[] }>;
}

type PathItem = { [method in Lowercase<HttpMethod>]?: OpenApiOperation };

export interface OpenApiDocument {
  openapi: "3.1.0";
  info: { title: string; version: string; description: string };
  servers: Array<{ url: string }>;
  tags: Array<{ name: string; description: string }>;
  paths: { [path: string]: PathItem };
  components: {
    securitySchemes: {
      apiKey: { type: "http"; scheme: "bearer"; description: string };
      oauth2: {
        type: "oauth2";
        flows: {
          authorizationCode: {
            authorizationUrl: string;
            tokenUrl: string;
            scopes: { [scope: string]: string };
          };
        };
      };
    };
  };
}

/** The base of every path in the registry. */
export const API_PATH_PREFIX = "/api/v1";

const SCOPES: { [scope: string]: string } = {
  read: "Read documents, vaults and the account",
  write: "Create, edit and delete documents and vaults",
};

const TAGS: Array<{ name: string; description: string }> = [
  { name: "read", description: "Endpoints an API key with the read scope may call" },
  { name: "write", description: "Endpoints an API key with the write scope may call" },
];

const SCHEMA_TYPES: { [type in ParamType]: OpenApiSchema["type"] } = {
  string: "string",
  number: "number",
  boolean: "boolean",
  json: "object",
};

function schemaOf(param: EndpointParam): OpenApiSchema {
  const schema: OpenApiSchema = { type: SCHEMA_TYPES[param.type] };
  if (param.description) schema.description = param.description;
  return schema;
}

/** `/docs/:id/tabs/:tabId` as OpenAPI spells it: `/docs/{id}/tabs/{tabId}`. */
export function openApiPath(path: string): string {
  return path.replace(/:(\w+)/g, "{$1}");
}

function pathParameters(path: string): OpenApiParameter[] {
  return pathParams(path).map((name) => ({ name, in: "path", required: true, schema: { type: "string" } }));
}

function queryParameters(params: readonly EndpointParam[]): OpenApiParameter[] {
  return params.map((p) => {
    const q: OpenApiParameter = { name: p.name, in: "query", required: p.required === true, schema: schemaOf(p) };
    if (p.description) q.description = p.description;
    return q;
  });
}

function requestBody(params: readonly EndpointParam[]): OpenApiRequestBody {
  const properties: { [name: string]: OpenApiSchema } = {};
  for (const p of params) properties[p.name] = schemaOf(p);
  const required = params.filter((p) => p.required).map((p) => p.name);
  const schema: OpenApiRequestBody["content"]["application/json"]["schema"] = { type: "object", properties };
  if (required.length) schema.required = required;
  return { required: required.length > 0, content: { "application/json": { schema } } };
}

function operation(e: DocEndpoint): OpenApiOperation {
  const op: OpenApiOperation = {
    operationId: e.id,
    summary: e.summary,
    tags: [e.scope],
    "x-scope": e.scope,
    responses: {
      "200": { description: "OK" },
      "401": { description: "No credential, or one this instance does not know" },
      "403": { description: "The key lacks the scope, or the caller lacks the role on the document" },
    },
    security: [{ apiKey: [e.scope] }, { oauth2: [e.scope] }],
  };
  if (e.skill) op.description = `${e.skill.whenToUse}\n\nReturns: ${e.skill.output}`;
  if (e.destructive) op["x-destructive"] = true;
  const params = e.params ?? [];
  const parameters = [...pathParameters(e.path), ...(e.method === "GET" ? queryParameters(params) : [])];
  if (parameters.length) op.parameters = parameters;
  if (e.method !== "GET" && params.length) op.requestBody = requestBody(params);
  return op;
}

/**
 * The OpenAPI 3.1 document for the endpoints agents may call.
 *
 * `endpoints` is the registry by default; a test passes its own.
 */
export function openApiDocument(addresses: OpenApiAddresses, endpoints: readonly DocEndpoint[] = ALL_ENDPOINTS): OpenApiDocument {
  const paths: { [path: string]: PathItem } = {};
  for (const e of endpoints) {
    if (e.humanOnly || e.flag) continue;
    const path = openApiPath(e.path);
    const item: PathItem = paths[path] ?? {};
    item[e.method.toLowerCase() as Lowercase<HttpMethod>] = operation(e);
    paths[path] = item;
  }
  return {
    openapi: "3.1.0",
    info: {
      title: "Markbase API",
      version: "1",
      description:
        "Collaborative markdown documents for people and their agents. Send an API key as a bearer token, or sign in with OAuth.",
    },
    servers: [{ url: `${addresses.serverUrl}${API_PATH_PREFIX}` }],
    tags: TAGS,
    paths,
    components: {
      securitySchemes: {
        apiKey: {
          type: "http",
          scheme: "bearer",
          description: "An API key from the app's API keys page, sent as `Authorization: Bearer <key>`.",
        },
        oauth2: {
          type: "oauth2",
          flows: {
            authorizationCode: {
              authorizationUrl: addresses.authorizationUrl,
              tokenUrl: addresses.tokenUrl,
              scopes: SCOPES,
            },
          },
        },
      },
    },
  };
}
