// Cloud transport coordinator (roadmap F1, cloud half — the sync lifecycle).
//
// Binds a Y.Doc to a persistence store and a pub/sub channel: hydrates from the
// saved snapshot, applies remote updates, publishes + persists local edits. The
// store and pub/sub are injected, so the lifecycle is unit-testable with no
// network or DB; the real Supabase adapter (a snapshot table + a Realtime
// channel) implements these two interfaces and is thin glue.
//
// Both interfaces are ASYNC because a real backend is — the browser editor and
// the worker both `await SyncSession.open(...)`, which loads before wiring up.
//
// Echo guard: updates that arrive from the bus (origin "remote") or the persisted
// snapshot (origin "persist") are applied but never re-published, so a change
// can't loop between clients.

import * as Y from "yjs";
import type { AgentActivity } from "./agent-activity";
import { namesAdded, refNames } from "../asset-refs";
import { snapshot } from "./sync";
import { getMarkdown, type Origin } from "./crdt";

/** Persisted document state, keyed by document id. */
export interface DocStore {
  load(docId: string): Promise<Uint8Array | null>;
  /** `images` are the names (`refNames`) of the images added here since the last save, and not only heard of from others. */
  save(docId: string, snapshot: Uint8Array, images?: string[]): Promise<void>;
  /**
   * `save` for a page that may be gone before it is answered: `update` holds
   * only what was not saved yet, since a browser lets little outlive its page.
   * Only for a store that merges what it is given; one that does not leaves it out.
   */
  saveLeaving?(docId: string, update: Uint8Array, images?: string[]): Promise<void>;
  /**
   * The snapshot if it is newer than what this client has been given, null when
   * there is nothing newer. A store that cannot tell leaves it out, and a
   * session catching up loads the whole document. Rejects when it cannot ask.
   */
  loadNewer?(docId: string): Promise<Uint8Array | null>;
}

/** A pub/sub channel carrying binary Yjs updates, keyed by document id. */
export interface DocPubSub {
  /**
   * Send an update to every other subscriber. Settles once the send has been
   * handed off (or has failed, which the implementation reports) — so a caller
   * that must not return before the broadcast has left, such as a request
   * handler on a serverless runtime, can await it. One that must not wait,
   * such as the editor on each keystroke, lets it go. Never rejects: a failed
   * broadcast is a missed keystroke for other clients, reconciled on their next
   * sync, and is logged, not thrown.
   */
  publish(docId: string, update: Uint8Array): void | Promise<void>;
  /**
   * `onJoined` is called each time the channel is joined, the first time and
   * after every lost connection: what was sent in between never arrives, so
   * the subscriber has to ask for it. A channel that misses nothing (a poll
   * with a cursor) never calls it.
   */
  subscribe(docId: string, onUpdate: (update: Uint8Array) => void, onJoined?: () => void): () => void;
  /** Hear what agents are doing in a document that is subscribed to. A transport that polls for edits hears nothing and leaves it out. */
  onActivity?(docId: string, heard: (activity: AgentActivity) => void): () => void;
}

const REMOTE: Origin = "remote";
const PERSIST: Origin = "persist";
/**
 * What `catchUp` fetched. Other people's text like REMOTE, but apart from it:
 * hearing it late says nothing about whose turn it is to record a version
 * (version-tracker.ts).
 */
export const CATCH_UP_ORIGIN: Origin = "catch-up";

/**
 * How long to wait for typing to pause before writing the snapshot, and the
 * longest a stream of edits may defer it.
 *
 * A snapshot is the WHOLE document, and a Y.Doc emits an update per transaction —
 * so saving on every update meant typing uploaded the entire document, over and
 * over, from whichever peer you were typing in. The delta goes out far sooner
 * (SEND_EVERY_MS: it is tiny, and it is what other peers need to stay live);
 * only the durable copy waits this long.
 *
 * The cap matters as much as the pause: without it, someone typing steadily for
 * a minute would never persist at all.
 */
const SAVE_QUIET_MS = 800;
const SAVE_MAX_WAIT_MS = 5_000;

/**
 * The least time between two live sends from one session: at most four a second.
 *
 * Every send is counted (and billed) once for the sender and once for each
 * reader, and a Y.Doc emits an update per keystroke, so four people typing sent
 * 170 messages a second. The first edit after a pause goes out at once; what
 * is typed in the next quarter second goes together. Nothing waits that long
 * to be safe: closing the session, or `flush` when the tab is hidden, sends
 * what is waiting, and the save carries it too.
 */
export const SEND_EVERY_MS = 250;

export class SyncSession {
  private closed = false;

  private constructor(
    readonly docId: string,
    readonly doc: Y.Doc,
    private readonly store: DocStore,
    private readonly unsubscribe: () => void,
    /** Send and write whatever is still waiting on the timers below. */
    private readonly flushWaiting: (leaving?: boolean) => void,
    /** Write again what a failed save left unwritten. */
    private readonly retrySave: () => void,
  ) {}

  /**
   * Open a synced session: hydrate from the store (or seed it so a later joiner
   * shares our causal base), subscribe for remote updates, and publish + persist
   * local edits.
   *
   * `loaded` lets a caller that has ALREADY read the snapshot hand it over
   * instead of making us fetch it again — openEditorDoc reads it to decide
   * whether to seed, and that was costing every doc open a second round trip for
   * bytes it already had. `undefined` means "not loaded"; `null` means "loaded,
   * and the cloud is empty".
   */
  static async open(
    docId: string,
    doc: Y.Doc,
    store: DocStore,
    pubsub: DocPubSub,
    loaded?: Uint8Array | null
  ): Promise<SyncSession> {
    const persisted = loaded === undefined ? await store.load(docId) : loaded;
    if (persisted) Y.applyUpdate(doc, persisted, PERSIST);
    else await store.save(docId, snapshot(doc));

    let session: SyncSession | null = null;
    const unsubscribe = pubsub.subscribe(
      docId,
      (update) => {
        Y.applyUpdate(doc, update, REMOTE);
        // Yjs holds back an update made on one this replica never got. The
        // text stops moving here until the missing one is fetched.
        if (doc.store.pendingStructs !== null) void session?.catchUp();
      },
      () => void session?.catchUp()
    );

    // The snapshot is taken when the save FIRES, not when it is scheduled, so a
    // deferred write still carries everything typed since.
    let saveTimer: ReturnType<typeof setTimeout> | null = null;
    let pendingSince = 0;

    // A snapshot also carries what other people typed, so only this side can
    // say which images were added here (docs.documents.shown_images). The text
    // is read around each run of edits made here, not at every keystroke:
    // `before` is what it showed when the run began, null between runs.
    let added = new Set<string>();
    let before: string[] | null = null;
    const names = () => refNames(getMarkdown(doc));
    const endRun = (): void => {
      if (before) for (const n of namesAdded(before, names())) added.add(n);
      before = null;
    };
    const heard = (origin: Origin) => origin === REMOTE || origin === PERSIST || origin === CATCH_UP_ORIGIN;
    doc.on("beforeTransaction", (tr: Y.Transaction) => {
      if (heard(tr.origin as Origin)) endRun();
      else before ??= names();
    });

    let saveFailed = false;
    /** Saves not answered yet, each by the images it names: the page takes them with it if it goes. */
    const saving = new Set<string[]>();
    /** What the store is known to hold. */
    let saved = Y.encodeStateVector(doc);
    const flushSave = (leaving = false): void => {
      if (saveTimer !== null) {
        clearTimeout(saveTimer);
        saveTimer = null;
      }
      if (pendingSince === 0 && !saveFailed && !(leaving && saving.size > 0)) return; // nothing waiting
      pendingSince = 0;
      saveFailed = false;
      endRun();
      const images = [...added, ...(leaving ? [...saving].flat() : [])];
      added = new Set();
      // Fire-and-forget persist. One that failed is told again with the next,
      // or when the connection is back (catchUp), whichever is first.
      const holds = Y.encodeStateVector(doc);
      const last = leaving && store.saveLeaving !== undefined;
      if (!last) saving.add(images);
      const write = last ? store.saveLeaving!(docId, Y.encodeStateAsUpdate(doc, saved), images) : store.save(docId, snapshot(doc), images);
      void write
        .then(
          () => void (saved = holds),
          (e) => {
            for (const n of images) added.add(n);
            saveFailed = true;
            throw e;
          },
        )
        .finally(() => saving.delete(images));
    };

    const scheduleSave = (): void => {
      const now = Date.now();
      if (pendingSince === 0) pendingSince = now;
      if (now - pendingSince >= SAVE_MAX_WAIT_MS) {
        flushSave(); // held off long enough — write it even mid-sentence
        return;
      }
      if (saveTimer !== null) clearTimeout(saveTimer);
      saveTimer = setTimeout(() => flushSave(), SAVE_QUIET_MS);
    };

    let unsent: Uint8Array[] = [];
    let sendTimer: ReturnType<typeof setTimeout> | null = null;
    const send = (): void => {
      if (sendTimer !== null) clearTimeout(sendTimer);
      sendTimer = null;
      if (unsent.length === 0) return;
      const update = unsent.length === 1 ? unsent[0] : Y.mergeUpdates(unsent);
      unsent = [];
      // Not awaited: this is typing, and the implementation reports its own failures.
      void pubsub.publish(docId, update);
      sendTimer = setTimeout(send, SEND_EVERY_MS);
    };

    doc.on("update", (update: Uint8Array, origin: Origin) => {
      if (heard(origin)) return;
      unsent.push(update);
      if (sendTimer === null) send(); // live: at once, or with what else is typed this quarter second
      scheduleSave(); // durable, shortly: it is the whole document
    });

    const flushWaiting = (leaving = false): void => {
      send();
      flushSave(leaving);
    };
    const retrySave = (): void => {
      if (saveFailed) flushSave();
    };
    session = new SyncSession(docId, doc, store, unsubscribe, flushWaiting, retrySave);
    return session;
  }

  /**
   * Fetch what this replica has missed: after a lost connection, and before
   * anything that speaks for the whole document, such as recording a version.
   * True when it now holds everything saved; false when the store could not
   * be asked, and it may be behind.
   *
   * `live` is for an edit known to have been made this moment: it is shown
   * like one the channel delivered, not as something heard of late.
   */
  async catchUp({ live = false } = {}): Promise<boolean> {
    if (this.closed) return false;
    try {
      const newer = await (this.store.loadNewer ? this.store.loadNewer(this.docId) : this.store.load(this.docId));
      if (this.closed) return false;
      if (newer) Y.applyUpdate(this.doc, newer, live ? REMOTE : CATCH_UP_ORIGIN);
      this.retrySave(); // the store answers again
      return true;
    } catch (e) {
      console.warn(`[crdt] ${this.docId} may be behind: ${e instanceof Error ? e.message : String(e)}`);
      return false;
    }
  }

  /**
   * Send and write what is waiting now instead of waiting out the timers.
   *
   * `leaving` for a page that may be gone before the save is answered.
   *
   * Also for changes that aren't typing and shouldn't be coalesced with it — the
   * open-time reconcile between a vault file and the cloud, say, which has to be
   * durable before anything else looks at the store.
   */
  flush({ leaving = false } = {}): void {
    this.flushWaiting(leaving);
  }

  /** Stop syncing. Anything still waiting is sent and written first. */
  close(): void {
    this.closed = true;
    this.flushWaiting();
    this.unsubscribe();
  }
}
