import type { LimitKind, LimitRefusal } from "@markbase/shared/limits";

// The files of a vault folder that a free limit (@markbase/shared/limits) keeps
// from being synced. They stay on this computer exactly as they are; this list
// is how the person finds out, and how the daemon knows what to try again once
// there is room.

/** One file that is only on this computer. */
export interface NotSyncedFile {
  path: string;
  limit: LimitKind;
  /** The API's own sentence. */
  reason: string;
  /** When it was first refused. Carried across restarts. */
  since: string;
}

/** Files are refused by the hundred; what follows from it happens once. */
const TOGETHER_MS = 500;
/** How long before a file that did not fit is sent again. */
const TRY_AGAIN_MS = 10 * 60_000;

export class NotSyncedFiles {
  private readonly files = new Map<string, NotSyncedFile & { triedAt: number }>();
  private readonly known: Map<string, string>;
  private fresh: string[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;

  /**
   * `before` is the list an earlier run left: its files are not news.
   * `changed` hears of every change to the list, with the files that are new.
   */
  constructor(
    before: readonly NotSyncedFile[],
    private readonly changed: (files: NotSyncedFile[], fresh: NotSyncedFile[]) => void
  ) {
    this.known = new Map(before.map((f) => [f.path, f.since]));
  }

  list(): NotSyncedFile[] {
    return [...this.files.values()]
      .map(({ path, limit, reason, since }) => ({ path, limit, reason, since }))
      .sort((a, b) => a.path.localeCompare(b.path));
  }

  /** The API would not take this file, for this limit. */
  refused(path: string, { limit, error }: LimitRefusal): void {
    const there = this.files.get(path);
    const since = there?.since ?? this.known.get(path);
    this.files.set(path, { path, limit, reason: error, since: since ?? new Date().toISOString(), triedAt: Date.now() });
    if (since === undefined) this.fresh.push(path);
    this.known.delete(path);
    if (there?.limit !== limit || there.reason !== error) this.tell();
  }

  /** The file is synced now, or gone, or no longer one to sync. */
  settled(path: string): void {
    if (this.files.delete(path)) this.tell();
  }

  /** The file changed, so it may fit now. */
  edited(path: string): void {
    const file = this.files.get(path);
    if (file) file.triedAt = 0;
  }

  /** Is it too soon to send this file again? */
  waiting(path: string): boolean {
    const file = this.files.get(path);
    return file !== undefined && Date.now() - file.triedAt < TRY_AGAIN_MS;
  }

  /** The files refused for this limit. */
  refusedFor(limit: LimitKind): string[] {
    return [...this.files.values()].filter((f) => f.limit === limit).map((f) => f.path);
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  private tell(): void {
    if (this.stopped) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      const files = this.list();
      const fresh = files.filter((f) => this.fresh.includes(f.path));
      this.fresh = [];
      this.changed(files, fresh);
    }, TOGETHER_MS);
  }
}

/** The list in a sentence or two, for a notification. Every host says the same. */
export function notSyncedSummary(files: readonly NotSyncedFile[]): string {
  if (files.length === 1) return `${files[0].path} is only on this computer. ${files[0].reason}`;
  return `${files.length.toLocaleString("en-US")} files are only on this computer. ${files[0].reason}`;
}
