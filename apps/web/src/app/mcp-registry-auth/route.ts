import { DEFAULT_APP_URL } from "@markbase/shared/instance";

// The proof that markbase.so is ours, for the official MCP Registry: it lets
// the server be published as so.markbase/markbase (server.json at the repo
// root, .github/workflows/publish-mcp-registry.yml). The registry reads it at
// /.well-known/mcp-registry-auth, by the rewrite in next.config.ts. Only the
// public key is here; the private one is the MCP_REGISTRY_PRIVATE_KEY secret.
//
// Answered on markbase.so only: a self-hosted copy serving it would let this
// key publish under that copy's domain.
const PROOF = "v=MCPv1; k=ed25519; p=gKAqij1KVDeUIGAsiIhp/WyLwo8Js4T3RpG/qW0wyqg=";

export function GET(req: Request): Response {
  if (new URL(req.url).hostname !== new URL(DEFAULT_APP_URL).hostname) {
    return new Response("Not found", { status: 404 });
  }
  return new Response(`${PROOF}\n`, { headers: { "content-type": "text/plain; charset=utf-8" } });
}
