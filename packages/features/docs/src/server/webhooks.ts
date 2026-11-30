import { randomBytes } from "node:crypto";
import { supabase } from "@markbase/server/supabase";
import type { WebhookSource } from "./webhook-sources";

// The webhooks a vault's owner made (docs.webhooks): where a tool sends what
// happened. One per source per vault. The secret is made here and shown once;
// a delivery proves itself with it the way its tool carries one
// (webhook-sources.ts). It is kept as it is, not hashed: GitHub signs each
// delivery with the secret, and only the secret itself can check that.
//
// A GitHub webhook also carries the repository it is for ("owner/name"), as
// the owner typed it in the Connections section: the timeline links a PR or a
// commit with it when the event came without a URL, and the Properties panel
// knows the vault has code to offer paths from.

export interface WebhookRow {
  id: string;
  vault_id: string;
  owner_id: string;
  source: WebhookSource;
  /** GitHub: "owner/name". Null for Grafana, and for a webhook made before repositories were kept. */
  repository: string | null;
  created_at: string;
  last_received_at: string | null;
}

const db = () => supabase.schema("docs").from("webhooks");
const COLUMNS = "id, vault_id, owner_id, source, repository, created_at, last_received_at";

/**
 * Make the webhook for a source in a vault, or give an existing one a new
 * secret. Either way the secret comes back once; nothing can show it again.
 * `repository` left undefined keeps what an existing webhook has.
 */
export async function createWebhook(input: { vaultId: string; ownerId: string; source: WebhookSource; repository?: string | null }): Promise<{ webhook: WebhookRow; secret: string; created: boolean }> {
  const secret = `mbw_${randomBytes(24).toString("base64url")}`;
  const { data: existing, error: readError } = await db().select(COLUMNS).eq("vault_id", input.vaultId).eq("source", input.source).maybeSingle();
  if (readError) throw new Error(`Couldn't read the vault's webhooks: ${readError.message}`);
  if (existing) {
    const { data, error } = await db()
      .update({ secret, ...(input.repository === undefined ? {} : { repository: input.repository }) })
      .eq("id", existing.id)
      .select(COLUMNS)
      .single();
    if (error) throw new Error(`Couldn't rotate the webhook's secret: ${error.message}`);
    return { webhook: data as WebhookRow, secret, created: false };
  }
  const { data, error } = await db()
    .insert({ vault_id: input.vaultId, owner_id: input.ownerId, source: input.source, repository: input.repository ?? null, secret })
    .select(COLUMNS)
    .single();
  if (error) throw new Error(`Couldn't create the webhook: ${error.message}`);
  return { webhook: data as WebhookRow, secret, created: true };
}

/** The webhook a delivery names, with the secret the delivery is checked against. */
export async function getWebhook(id: string): Promise<(WebhookRow & { secret: string }) | null> {
  const { data, error } = await db().select(`${COLUMNS}, secret`).eq("id", id).maybeSingle();
  if (error) throw new Error(`Couldn't read the webhook: ${error.message}`);
  return (data as (WebhookRow & { secret: string }) | null) ?? null;
}

/** An account's webhooks, in one vault when one is named. */
export async function listWebhooks(ownerId: string, vaultId?: string | null): Promise<WebhookRow[]> {
  let q = db().select(COLUMNS).eq("owner_id", ownerId).order("created_at", { ascending: true });
  if (vaultId) q = q.eq("vault_id", vaultId);
  const { data, error } = await q;
  if (error) throw new Error(`Couldn't list the webhooks: ${error.message}`);
  return (data ?? []) as WebhookRow[];
}

/** The repository the vault's GitHub connection names, or null without one. */
export async function githubRepositoryOf(vaultId: string | null): Promise<string | null> {
  if (!vaultId) return null;
  const { data, error } = await db().select("repository").eq("vault_id", vaultId).eq("source", "github").maybeSingle();
  if (error) throw new Error(`Couldn't read the vault's GitHub connection: ${error.message}`);
  return (data as { repository: string | null } | null)?.repository ?? null;
}

/** Note that a delivery just arrived and was accepted. */
export async function touchWebhook(id: string): Promise<void> {
  const { error } = await db().update({ last_received_at: new Date().toISOString() }).eq("id", id);
  if (error) throw new Error(`Couldn't note the delivery: ${error.message}`);
}
