// A caller's role on one document. Authorization is per-doc and
// capability-based, not a global role. The type lives here because an endpoint
// description names the role it needs (endpoints.ts) and that description is
// read by the browser, the CLI and the MCP server; the rules that resolve and
// compare capabilities are the docs feature's, in its server/auth.ts.

export type Capability = "owner" | "editor" | "commenter" | "viewer";

/** What a member of a team's vault may do with what it shares, the most first. */
export const VAULT_ACCESS = ["editor", "commenter", "viewer"] as const;
export type VaultAccess = (typeof VAULT_ACCESS)[number];

export const isVaultAccess = (v: string | number | boolean | object | null | undefined): v is VaultAccess =>
  VAULT_ACCESS.some((a) => a === v);
