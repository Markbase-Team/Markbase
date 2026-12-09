import { openApiDocument } from "@markbase/shared/docs/openapi";
import { authorizationServerMetadata } from "@markbase/server/mcp-oauth";
import { CORS_HEADERS } from "@/lib/agent-auth";

// GET /api/v1/openapi.json: the HTTP API as an OpenAPI 3.1 document, made from
// the endpoint registry (@markbase/shared/docs/openapi). What the tool
// aggregators and the ChatGPT app directory read to build their integration.
// Public, like the manifest at /api/v1: it describes the API and holds no data.
export function GET(): Response {
  const origin = (process.env.APP_URL ?? "https://markbase.so").replace(/\/+$/, "");
  const oauth = authorizationServerMetadata(origin);
  const document = openApiDocument({
    serverUrl: origin,
    authorizationUrl: oauth.authorization_endpoint,
    tokenUrl: oauth.token_endpoint,
  });
  return Response.json(document, {
    headers: {
      ...CORS_HEADERS,
      "Cache-Control": "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400",
    },
  });
}
