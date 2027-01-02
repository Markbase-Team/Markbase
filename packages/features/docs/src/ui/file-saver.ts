import type { FileSaveResult } from "@markbase/shared/docs";

// Saving a Word document or a deck as it is edited.
//
// A file is saved whole, a moment after the last change and at least every so
// often while someone goes on typing. Each save says which copy it was made
// from. When somebody else has saved another since, nothing is overwritten: it
// stops, and the person says which one to keep.

export type Saving =
  | { state: "saved" }
  /** Changes that are not in the vault yet, whether or not they are on their way. */
  | { state: "saving" }
  /** It did not work. Tried again with the next change, when `save` is called, and by `retry`. */
  | { state: "failed"; reason: string }
  | { state: "newer" };

export interface OpenFile {
  /** Rises with every change to the file, and not with a click or a scroll. */
  revision: () => number;
  bytes: () => Promise<Uint8Array<ArrayBuffer> | null>;
}

const OFFLINE = "Your changes are not saved. Check your connection.";
const SOMEONE_ELSES = "It was changed somewhere else while you were editing it.";

const QUIET_MS = 2_000;
const MOST_MS = 20_000;

export class FileSaver {
  private file: OpenFile | null = null;
  private saved = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private since: number | null = null;
  private going: Promise<void> | null = null;
  private stopped = false;
  saving: Saving = { state: "saved" };

  constructor(
    /** The sha256 of the copy in the vault that what is open was made from. */
    public base: string,
    private readonly send: (bytes: Uint8Array<ArrayBuffer>, base: string) => Promise<FileSaveResult>,
    private readonly onChange: (saving: Saving) => void
  ) {}

  /** The file is open in its editor, as it is in the vault unless it was `changed` while it opened. */
  opened(file: OpenFile, changed: boolean): void {
    this.file = file;
    this.saved = changed ? NaN : file.revision();
    this.touched();
  }

  get unsaved(): boolean {
    return this.file !== null && this.file.revision() !== this.saved;
  }

  /** Something happened in the editor, which may have been a change. */
  touched(): void {
    if (!this.unsaved || this.stopped) return;
    if (this.saving.state !== "saving") this.say({ state: "saving" });
    this.since ??= Date.now();
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.save(), Math.max(0, Math.min(QUIET_MS, this.since + MOST_MS - Date.now())));
  }

  /** Save now what is not saved. Never rejects: `saving` says how it went. */
  save(): Promise<void> {
    clearTimeout(this.timer);
    if (this.stopped) return Promise.resolve();
    // One at a time: the next is made from the copy this one leaves.
    return (this.going ??= this.once().finally(() => {
      this.going = null;
      if (this.saving.state === "saving") this.touched();
    }));
  }

  /** Try again what the connection stopped. What was refused would be refused again. */
  retry(): void {
    if (this.saving.state === "failed" && this.saving.reason === OFFLINE) void this.save();
  }

  /**
   * Save what is left as the editor closes. It is asked for the file at once,
   * while it is still there. What could not be saved comes back, for the person
   * to keep: there is no page left to try again from.
   */
  async close(): Promise<{ bytes: Uint8Array<ArrayBuffer>; reason: string } | null> {
    clearTimeout(this.timer);
    const { file } = this;
    if (!file || !this.unsaved) return null;
    const revision = file.revision();
    const written = file.bytes();
    const overtaken = this.stopped;
    await this.going;
    this.stopped = true;
    clearTimeout(this.timer);
    if (this.saved === revision) return null;
    const bytes = await written.catch(() => null);
    if (!bytes) return null;
    if (overtaken) return { bytes, reason: SOMEONE_ELSES };
    const sent = await this.send(bytes, this.base).catch(() => ({ ok: false as const, newer: false as const, reason: "Check your connection." }));
    if (sent.ok) return null;
    return { bytes, reason: sent.newer ? SOMEONE_ELSES : sent.reason };
  }

  /** Save this copy over `theirs`, the newer one. */
  keepMine(theirs: string): Promise<void> {
    this.base = theirs;
    this.stopped = false;
    this.say({ state: "saving" });
    return this.save();
  }

  private async once(): Promise<void> {
    const { file } = this;
    if (!file || !this.unsaved) return;
    this.since = null;
    const revision = file.revision();
    try {
      const bytes = await file.bytes();
      if (!bytes) return this.say({ state: "failed", reason: "The editor could not write this file. Download a copy to keep your changes." });
      const sent = await this.send(bytes, this.base);
      if (sent.ok) {
        this.base = sent.sha256;
        this.saved = revision;
        this.say({ state: this.unsaved ? "saving" : "saved" });
      } else if (sent.newer) {
        this.stopped = true;
        this.say({ state: "newer" });
      } else this.say({ state: "failed", reason: sent.reason });
    } catch (e) {
      console.error("[file] save:", e);
      this.say({ state: "failed", reason: OFFLINE });
    }
  }

  private say(saving: Saving): void {
    this.saving = saving;
    this.onChange(saving);
  }
}
