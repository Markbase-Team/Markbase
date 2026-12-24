// Supabase Realtime adapter for the CRDT sync transport (roadmap F1, cloud half).
//
// Implements the DocPubSub shape the SyncSession expects over one Realtime
// broadcast channel per document. Yjs updates are binary, transported as base64
// text.
//
// Only the pub/sub half lives here now. Snapshots used to be read and written
// by every client straight into docs.doc_crdt with the publishable key; since
// security lockdown stage 2 the web API is the only reader and writer of that
// table (crdt-api.ts is what a client uses; server/crdt-store.ts is what the
// API uses), and a client's Realtime connection carries nothing but live
// deltas.
//
// Who may join: the channel is PRIVATE (`doc:<docId>`), so Realtime checks the
// socket's JWT against the policies in the stage-2 migration — a viewer may
// receive, an editor may send, a stranger gets neither. That is the browser,
// which has a session. The server publishes to it with the secret key. The
// daemons and the desktop app hold an API key and no JWT, so they are not on
// Realtime at all; see crdt-api.ts.

import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import type { DocPubSub } from "./transport";

export {
  DB_MAX_ATTEMPTS,
  dbRetryDelay,
  isTransientDbError,
  retryingDb,
  type DbError,
  type DbResult,
} from "./db-retry";

// Portable base64 (browser + Node): btoa/atob operate on binary strings.
export function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** The private channel a document's live edits travel on. */
export function docTopic(docId: string): string {
  return `doc:${docId}`;
}

const UPDATE_EVENT = "update";

/** Relay Yjs updates over a Supabase Realtime broadcast channel per document. */
export class SupabaseDocPubSub implements DocPubSub {
  private readonly channels = new Map<string, RealtimeChannel>();

  // The client is always handed in: the browser passes its session client, the
  // server its secret-key one. This file runs in both, so it names neither.
  constructor(private readonly client: SupabaseClient) {}

  private open(docId: string): RealtimeChannel {
    const ch = this.client.channel(docTopic(docId), {
      config: { broadcast: { self: false }, private: true },
    });
    this.channels.set(docId, ch);
    return ch;
  }

  private ensure(docId: string): RealtimeChannel {
    return this.channels.get(docId) ?? this.open(docId);
  }

  /**
   * Send an update to the document's channel. On a channel this client has
   * joined it goes over the socket; on one it has not — the server, which only
   * ever publishes — it is posted to the broadcast endpoint instead, so a
   * subscriber-less sender still reaches every subscriber. realtime-js used to
   * make that choice itself inside send(); it now asks for it explicitly.
   *
   * Resolves once the send has settled, so a request handler can await it
   * rather than return while the message is still in flight. Never rejects:
   * a broadcast that does not go out is a missed keystroke for other clients,
   * which the CRDT reconciles on their next sync — but it is SAID, because a
   * silent miss looked, for a while, like live update not working at all.
   */
  async publish(docId: string, update: Uint8Array): Promise<void> {
    await sendOn(this.ensure(docId), docId, { u: bytesToBase64(update) });
  }

  subscribe(docId: string, onUpdate: (update: Uint8Array) => void, onJoined?: () => void): () => void {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let current: RealtimeChannel;

    const listen = (ch: RealtimeChannel, closes: number): void => {
      current = ch;
      ch.on("broadcast", { event: UPDATE_EVENT }, (msg: { payload: { u: string } }) =>
        onUpdate(base64ToBytes(msg.payload.u))
      );
      ch.subscribe((status) => {
        if (stopped || current !== ch) return;
        if (status === "SUBSCRIBED") {
          closes = 0;
          onJoined?.();
          return;
        }
        // realtime-js joins again by itself after an error or a lost socket.
        // A channel the SERVER closed (its token ran out in a background tab)
        // is dropped for good, so it needs a new one.
        if (status !== "CLOSED") return;
        clearTimeout(timer);
        timer = setTimeout(() => listen(this.open(docId), closes + 1), rejoinDelay(closes));
      });
    };
    listen(this.ensure(docId), 0);

    return () => {
      stopped = true;
      clearTimeout(timer);
      if (this.channels.get(docId) !== current) return;
      this.channels.delete(docId);
      void this.client.removeChannel(current).catch(() => {});
    };
  }
}

/** How long to wait before opening a channel again the server has closed `closes` times running. */
function rejoinDelay(closes: number): number {
  return Math.min(1_000 * 2 ** closes, 30_000);
}

async function sendOn(
  ch: RealtimeChannel,
  docId: string,
  payload: { u: string }
): Promise<void> {
  const say = (why: string) =>
    console.warn(`[crdt] broadcast for ${docId} on ${ch.topic} did not go out: ${why}`);
  try {
    if (ch.state === "joined") {
      const status = await ch.send({ type: "broadcast", event: UPDATE_EVENT, payload });
      if (status !== "ok") say(status);
    } else {
      await ch.httpSend(UPDATE_EVENT, payload);
    }
  } catch (e) {
    say(e instanceof Error ? e.message : String(e));
  }
}
