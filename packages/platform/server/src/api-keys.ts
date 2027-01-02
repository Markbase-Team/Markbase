import { createHash, randomBytes } from "node:crypto";
import { supabase } from "./supabase";
import { isProvider, type Provider } from "@markbase/shared/agent-sessions";
import type { AccountKey } from "@markbase/shared/account-keys";
import type { KeyCapability } from "@markbase/shared/auth";
import { agentOfKey, type AgentId, type ConnectedAgent } from "@markbase/shared/connect-links";
import { maybeGrokBot } from "@markbase/shared/grok-bot";

export type ApiScope = "read" | "write";

// A key/agent's capability ceiling on docs (owner > editor > commenter >
// viewer). NULL means full owner (backward-compatible default). The type is
// @markbase/shared's, because the gate forwards the ceiling to features on the caller
// header and the reader there must agree with the column here.
export type ApiCapability = KeyCapability;

// Public metadata about a key — never includes the hash or the plaintext.
export interface ApiKey {
  id: string;
  name: string;
  key_prefix: string;
  scopes: ApiScope[];
  last_used_at: string | null;
  created_at: string;
  /** The auth user this key belongs to; scopes everything the key can reach. */
  owner_id: string | null;
  /** Capability ceiling for this key/agent; null = full owner. */
  capability: ApiCapability | null;
  /** Which agent tool this connection came from (claude_code, codex, …). */
  provider: Provider;
  /** `claude --version` on the machine holding this key; null if not installed. */
  claude_version: string | null;
}

const META =
  "id, name, key_prefix, scopes, last_used_at, created_at, owner_id, capability, provider, claude_version";

function normalizeCapability(cap?: string | null): ApiCapability | null {
  const allowed: ApiCapability[] = ["owner", "editor", "commenter", "viewer"];
  const v = String(cap ?? "").trim().toLowerCase();
  return (allowed as string[]).includes(v) ? (v as ApiCapability) : null;
}
const TOKEN_PREFIX = "jsk_";

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function normalizeScopes(scopes?: string[]): ApiScope[] {
  const allowed: ApiScope[] = ["read", "write"];
  const picked = (scopes ?? allowed)
    .map((s) => String(s).trim().toLowerCase())
    .filter((s): s is ApiScope => (allowed as string[]).includes(s));
  return picked.length ? Array.from(new Set(picked)) : ["read", "write"];
}

export async function listApiKeys(ownerId: string): Promise<ApiKey[]> {
  const { data, error } = await supabase
    .from("api_keys")
    .select(META)
    .eq("owner_id", ownerId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as ApiKey[];
}

// Create a key. Returns the metadata plus the plaintext token, which is shown
// to the owner once and never stored (only its hash is).
export async function createApiKey(input: {
  name: string;
  scopes?: string[];
  ownerId: string;
  ownerEmail: string | null;
  /** Capability ceiling for this agent; omit/null = full owner. */
  capability?: string | null;
  /** Origin of this connection; defaults to 'unknown' (captured later at runtime). */
  provider?: Provider;
  /** `claude --version` as probed by the CLI on this machine, if present. */
  claudeVersion?: string | null;
  /**
   * Mint this key INERT, to be activated by `confirmApiKey` once the client says
   * it arrived. Opt-in, so a client that doesn't know to confirm still gets a
   * working key.
   *
   * For the device-auth flow: the key used to go live the moment the browser
   * reached the approve route, and was then redirected at a loopback that might
   * not be listening. Every abandoned attempt left a full-access credential in an
   * address bar. Unconfirmed keys authenticate nothing and are swept.
   */
  requiresConfirmation?: boolean;
}): Promise<{ apiKey: ApiKey; token: string }> {
  const token = TOKEN_PREFIX + randomBytes(24).toString("base64url");
  const { data, error } = await supabase
    .from("api_keys")
    .insert({
      name: input.name,
      key_prefix: token.slice(0, 12),
      key_hash: hashToken(token),
      scopes: normalizeScopes(input.scopes),
      owner_id: input.ownerId,
      owner_email: input.ownerEmail,
      capability: normalizeCapability(input.capability),
      claude_version: input.claudeVersion?.trim() || null,
      // Explicit either way. Left to the column default this would be NULL, and
      // the sweep would delete every key half an hour after it was issued.
      confirmed_at: input.requiresConfirmation ? null : new Date().toISOString(),
      ...(isProvider(input.provider) ? { provider: input.provider } : {}),
    })
    .select(META)
    .single();
  if (error) throw error;
  return { apiKey: data as ApiKey, token };
}

/**
 * Activate a key its client has just received. Returns false if the token is
 * unknown or was already confirmed.
 *
 * This is the second half of mint-after-confirm, and the only operation allowed
 * to touch an unconfirmed key — everything else refuses to see it. Single-use by
 * construction (`confirmed_at is null` in the filter), so a replayed confirm is
 * a no-op rather than a way to resurrect a swept key.
 */
export async function confirmApiKey(token: string): Promise<boolean> {
  if (!token) return false;
  const { data, error } = await supabase
    .from("api_keys")
    .update({ confirmed_at: new Date().toISOString() })
    .eq("key_hash", hashToken(token))
    .is("confirmed_at", null)
    .select("id");
  if (error) throw error;
  return (data?.length ?? 0) > 0;
}

/**
 * What the desktop app's own sign-in key is named (see /cli-auth/approve). It
 * is how the app's sync reaches the account, not an agent the person
 * connected, so `hasAgentConnection` leaves it out.
 */
export const DESKTOP_KEY_NAME = "Markbase Desktop";
/** The names /cli-auth/approve gives the keys of `markbase login` and of markdream. */
export const CLI_KEY_NAME = "markbase CLI";
export const MARKDREAM_KEY_NAME = "markdream";

/** A key one of Markbase's own apps signs in with: its name, and the day it was made. */
export const appKeyName = (app: string, day: string): string => `${app} · ${day}`;

/**
 * Is this the name of a key one of Markbase's own apps signed in with? Such a
 * key may make more requests (@markbase/server/limits), so nothing else may be
 * given a name like it.
 */
export function isAppKeyName(name: string): boolean {
  return [DESKTOP_KEY_NAME, CLI_KEY_NAME, MARKDREAM_KEY_NAME].some((app) => name.startsWith(appKeyName(app, "")));
}

/** Is this key, by its row's id, the one the desktop app signed in with: is it the person who is calling, and not an agent of theirs? */
export async function isDesktopKey(id: string): Promise<boolean> {
  const { data, error } = await supabase.from("api_keys").select("name").eq("id", id).maybeSingle();
  if (error) throw error;
  return typeof data?.name === "string" && data.name.startsWith(appKeyName(DESKTOP_KEY_NAME, ""));
}

/**
 * The keys an account's owner works with: made by hand, or an agent's. The
 * ones the apps sign in with are left out, and so is one its client never
 * collected. Newest first.
 */
export async function accountKeys(ownerId: string): Promise<AccountKey[]> {
  const { data, error } = await supabase
    .from("api_keys")
    .select("id, name, key_prefix, scopes, last_used_at, created_at, capability")
    .eq("owner_id", ownerId)
    .not("confirmed_at", "is", null)
    .order("created_at", { ascending: false })
    .returns<Pick<ApiKey, "id" | "name" | "key_prefix" | "scopes" | "last_used_at" | "created_at" | "capability">[]>();
  if (error) throw error;
  return (data ?? [])
    .filter((key) => !isAppKeyName(key.name))
    .map(({ scopes, capability, ...key }) => ({ ...key, access: scopes.includes("write") ? (capability ?? "owner") : "viewer" }));
}

/**
 * Has this account connected an agent? True when it holds a working key other
 * than the desktop app's own: one minted by the connector sign-in (/oauth), by
 * `markbase mcp install` or `markbase login`, or made by hand in the
 * dashboard. A key minted and never collected by its client does not count.
 *
 * Asked when the app is about to offer "Connect an agent": a person who added
 * Markbase as a connector inside their AI app has one, and being asked to
 * connect it again reads as the first connection not having worked.
 */
export async function hasAgentConnection(ownerId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from("api_keys")
    .select("id")
    .eq("owner_id", ownerId)
    .not("confirmed_at", "is", null)
    .not("name", "like", `${DESKTOP_KEY_NAME}%`)
    .limit(1);
  if (error) throw error;
  return (data?.length ?? 0) > 0;
}

export async function deleteApiKey(id: string, ownerId: string): Promise<void> {
  const { error } = await supabase
    .from("api_keys")
    .delete()
    .eq("id", id)
    .eq("owner_id", ownerId);
  if (error) throw error;
  forgetVerifiedKeys();
}

/**
 * How long a verified key is trusted without asking the database again. A
 * daemon sends several requests a second under one key, and each used to cost
 * a lookup; this makes it one lookup per window per server instance. The price
 * is that a revoked key, or a lowered capability, can keep working for up to
 * this long on an instance that had it cached. Only valid keys are cached.
 */
export const KEY_CACHE_MS = 30_000;
/** `last_used_at` says roughly when, not exactly: written at most this often. */
export const LAST_USED_EVERY_MS = 5 * 60_000;

const verified = new Map<string, { key: ApiKey; at: number }>();

/** Forget every cached key — after a change made through this instance. */
export function forgetVerifiedKeys(): void {
  verified.clear();
}

// Look up a key by its plaintext token. Returns the metadata if valid, else
// null. Best-effort updates last_used_at (never blocks the request).
export async function verifyApiKey(token: string, now: number = Date.now()): Promise<ApiKey | null> {
  if (!token) return null;
  const hash = hashToken(token);
  const hit = verified.get(hash);
  if (hit && now - hit.at < KEY_CACHE_MS) return hit.key;
  verified.delete(hash);
  const { data, error } = await supabase
    .from("api_keys")
    .select("*")
    // Minted but never acknowledged by its client — it reached a closed loopback,
    // or a browser tab nobody came back to. It authenticates nothing until
    // confirmApiKey says it arrived, and the sweep removes it.
    .not("confirmed_at", "is", null)
    .eq("key_hash", hash)
    .maybeSingle();
  if (error || !data) return null;
  const row = data as ApiKey & { key_hash: string };
  const usedAt = row.last_used_at ? Date.parse(row.last_used_at) : 0;
  if (!(now - usedAt < LAST_USED_EVERY_MS)) {
    void supabase
      .from("api_keys")
      .update({ last_used_at: new Date(now).toISOString() })
      .eq("id", row.id)
      .then(
        () => {},
        () => {}
      );
  }
  // Return only public metadata — never the hash. owner_id identifies whose
  // data this key may reach (the worker + agent API scope by it).
  const key: ApiKey = {
    id: row.id,
    name: row.name,
    key_prefix: row.key_prefix,
    scopes: row.scopes,
    last_used_at: row.last_used_at,
    created_at: row.created_at,
    owner_id: row.owner_id,
    capability: normalizeCapability(row.capability),
    provider: isProvider(row.provider) ? row.provider : "unknown",
    claude_version: row.claude_version ?? null,
  };
  verified.set(hash, { key, at: now });
  return key;
}

// Record (or clear) a connection's Claude Code version. The worker reports it
// on its slow sweep through PATCH /api/v1/worker/claude-version, and the API
// — which already resolved the bearer token to this key — records it here, so
// installing or removing Claude Code after `markbase login` is picked up
// without re-auth. Owner-scoped like every other key write.
export async function setClaudeVersion(
  keyId: string,
  ownerId: string,
  version: string | null
): Promise<void> {
  const { error } = await supabase
    .from("api_keys")
    .update({ claude_version: version?.trim() || null })
    .eq("id", keyId)
    .eq("owner_id", ownerId);
  if (error) throw error;
}

// Does this user have Claude Code anywhere? True when any of their connections
// reports a version. Drives the Claude-Code-only feature gates (see features.ts).
export async function hasClaudeCode(ownerId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from("api_keys")
    .select("id")
    .eq("owner_id", ownerId)
    .not("claude_version", "is", null)
    .limit(1);
  if (error) throw error;
  return (data?.length ?? 0) > 0;
}

/**
 * The agents connected to this account: every working key that belongs to one
 * (see agentOfKey), one entry per agent, with its latest use. The desktop
 * app's own key is not an agent, and a key minted but never collected by its
 * client does not count, as in hasAgentConnection.
 */
export async function connectedAgents(ownerId: string): Promise<ConnectedAgent[]> {
  const { data, error } = await supabase
    .from("api_keys")
    .select("name, provider, last_used_at")
    .eq("owner_id", ownerId)
    .not("confirmed_at", "is", null)
    .not("name", "like", `${DESKTOP_KEY_NAME}%`)
    .returns<{ name: string; provider: string; last_used_at: string | null }[]>();
  if (error) throw error;
  const latest = new Map<ConnectedAgent["agent"], string | null>();
  const sure = new Set<ConnectedAgent["agent"]>();
  for (const key of data ?? []) {
    const agent = agentOfKey(key);
    if (!agent) continue;
    if (!maybeGrokBot(key)) sure.add(agent);
    const seen = latest.get(agent) ?? null;
    latest.set(agent, seen && (!key.last_used_at || seen > key.last_used_at) ? seen : key.last_used_at);
  }
  return [...latest].map(([agent, last_used_at]) => ({ agent, last_used_at, ...(!sure.has(agent) && { maybeGrokBot: true as const }) }));
}

/**
 * Disconnect an agent from this account: delete every key that belongs to it
 * (see agentOfKey), so each stops working at once. The desktop app's own key
 * is never one. Answers how many were deleted.
 */
export async function disconnectAgent(ownerId: string, agent: AgentId): Promise<number> {
  const { data, error } = await supabase
    .from("api_keys")
    .select("id, name, provider")
    .eq("owner_id", ownerId)
    .not("name", "like", `${DESKTOP_KEY_NAME}%`)
    .returns<{ id: string; name: string; provider: string }[]>();
  if (error) throw error;
  const ids = (data ?? []).filter((key) => agentOfKey(key) === agent).map((key) => key.id);
  if (ids.length === 0) return 0;
  const { error: deleteError } = await supabase.from("api_keys").delete().eq("owner_id", ownerId).in("id", ids);
  if (deleteError) throw deleteError;
  forgetVerifiedKeys();
  return ids.length;
}
