import * as Y from "yjs";
import { getMarkdown, observeMarkdown, type Origin } from "./crdt";
import { CATCH_UP_ORIGIN } from "./transport";
import { keepTypist, noteCuts, noteTypist, recordEdits, unrecordedEdits } from "./typists";
import { appendVersion, listVersions, shouldCheckpoint, versionContent, versionCount, type VersionCredit } from "./versions";

// When a client that holds a live Y.Doc should cut a version, and the one rule
// that keeps it honest: only for changes that came in under ITS origin.
//
// Two clients keep a document open and record versions for the edits made
// there — the vault daemon for edits off its disk, the browser editor for
// what is typed in it. Both see every change, including the ones that arrive
// over the bus from somebody else, and a version cut after one of those
// credits that somebody's work to this client's author. The daemon had the
// guard; the browser did not, and credited whatever an agent wrote through
// the API to whoever had the document open when its idle ticker fired. One
// tracker, with the guard built in, for both.
//
// The cadence is shouldCheckpoint's (a thought finished, or a long session
// cut into pieces); this only remembers what that needs between asks.

export class VersionTracker {
  private lastEditAt = 0;
  private lastOrigin: Origin = null;
  private lastAt: number | null = null;
  private lastContent = "";
  private readonly detach: () => void;

  /**
   * Track `doc` for the client whose changes carry `ownOrigin`. Picks up
   * where the document's history left off, so the first edit here is not
   * mistaken for the document's first version ever. A corrupted entry must
   * not take the client down with it: history then starts fresh from here.
   */
  constructor(
    private readonly doc: Y.Doc,
    private readonly ownOrigin: Origin,
    /** For an editor: whose typing arrives under `ownOrigin`. */
    private readonly typist: () => string | undefined = () => undefined
  ) {
    try {
      const already = versionCount(doc);
      const last = listVersions(doc).at(-1);
      if (last) {
        this.lastAt = last.at;
        this.lastContent = versionContent(doc, already - 1);
      }
    } catch {
      // keep going regardless — content matters more than its history
    }
    const letGo = keepTypist(doc);
    const unobserve = observeMarkdown(doc, (origin, event) => {
      // Text this client had missed, fetched late: an edit made here before it
      // came is still this client's to record.
      if (origin === CATCH_UP_ORIGIN) return;
      this.lastEditAt = Date.now();
      this.lastOrigin = origin;
      const name = this.isOwn(origin) ? this.typist() : undefined;
      if (!name) return;
      noteTypist(this.doc, name);
      noteCuts(this.doc, name, event);
    });
    this.detach = () => {
      unobserve();
      letGo();
    };
  }

  /** When the last version was recorded; null when the document has none. */
  get lastVersionAt(): number | null {
    return this.lastAt;
  }

  /** The text the last version recorded. */
  get lastVersionContent(): string {
    return this.lastContent;
  }

  /**
   * Is a version due, and is it this client's to record? A change that
   * arrived under another origin was made elsewhere, on somebody else's
   * machine, and crediting it here is exactly the misattribution to avoid.
   */
  due(now: number = Date.now()): boolean {
    if (!this.isOwn(this.lastOrigin)) return false;
    return shouldCheckpoint({
      now,
      lastEditAt: this.lastEditAt,
      lastVersionAt: this.lastAt,
      lastVersionContent: this.lastContent,
      content: getMarkdown(this.doc),
    });
  }

  /**
   * Record the document as it stands, credited as `credit` says, at `now` —
   * the one clock, so what the version says and what the next tracker resumes
   * from agree. What an editor's typist wrote is theirs, in a version of its
   * own; in an editor, text nobody is known to have typed is credited to
   * nobody. False when there is nothing new.
   */
  record(credit: VersionCredit, now: number = Date.now()): boolean {
    const content = getMarkdown(this.doc);
    const recorded = versionCount(this.doc) === 0
      ? appendVersion(this.doc, content, { ...credit, at: now })
      : recordEdits(this.doc, unrecordedEdits(this.doc), { unknown: this.typist() ? {} : credit, at: now });
    if (recorded) this.lastAt = now;
    // Someone else may have recorded it first: it is recorded either way.
    this.lastContent = content;
    return recorded;
  }

  /**
   * Made here: under this client's origin, or an undo or redo of edits made
   * under it. Yjs applies those under the undo manager as their origin, so
   * without this an undo was never recorded, and the next writer's version
   * took it in under their name.
   */
  private isOwn(origin: Origin): boolean {
    if (origin === this.ownOrigin) return true;
    return origin instanceof Y.UndoManager && this.ownOrigin !== null && origin.trackedOrigins.has(this.ownOrigin);
  }

  stop(): void {
    this.detach();
  }
}
