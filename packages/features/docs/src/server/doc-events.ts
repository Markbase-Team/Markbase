import { supabase } from "@markbase/server/supabase";
import type { DocEventFields, LinkReason, StoredDocEvent } from "@markbase/shared/docs";
import type { IncomingEvent, WebhookSource } from "./webhook-sources";

// Outside events on a document's timeline (docs.doc_events): one row per
// event per document it was linked to, keyed by the tool's own id so the same
// delivery twice is one row. Written only here, by the API.

export interface NewDocEvent {
  vaultId: string;
  docId: string;
  source: WebhookSource;
  event: IncomingEvent;
  /** The fields as they are kept for this document: the event's, plus what the link found. */
  fields: DocEventFields;
  linkReason: Exclude<LinkReason, "self">;
  linkDetail: string | null;
}

const db = () => supabase.schema("docs").from("doc_events");
const COLUMNS = "id, source, kind, external_id, at, actor_name, title, ref, url, fields, link_reason, link_detail";

/** Keep the events, skipping any already kept. How many are new. */
export async function addDocEvents(events: readonly NewDocEvent[]): Promise<number> {
  if (events.length === 0) return 0;
  const rows = events.map((e) => ({
    vault_id: e.vaultId,
    doc_id: e.docId,
    source: e.source,
    kind: e.event.kind,
    external_id: e.event.externalId,
    at: e.event.at,
    actor_name: e.event.actorName,
    title: e.event.title,
    ref: e.event.ref,
    url: e.event.url,
    fields: e.fields,
    link_reason: e.linkReason,
    link_detail: e.linkDetail,
  }));
  const { data, error } = await db().upsert(rows, { onConflict: "doc_id,source,kind,external_id", ignoreDuplicates: true }).select("id");
  if (error) throw new Error(`Couldn't keep the events: ${error.message}`);
  return (data ?? []).length;
}

/** A document's outside events, oldest first. */
export async function listDocEvents(docId: string): Promise<StoredDocEvent[]> {
  const { data, error } = await db().select(COLUMNS).eq("doc_id", docId).order("at", { ascending: true });
  if (error) throw new Error(`Couldn't read the document's events: ${error.message}`);
  return (data ?? []) as StoredDocEvent[];
}
