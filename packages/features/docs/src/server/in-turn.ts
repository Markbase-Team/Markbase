// Many writes to one document at the same moment.
//
// A write to a document loads its whole snapshot, changes it and saves it with
// a compare-and-swap, so of the writes that start together one wins and the
// rest start over. With fifty agents on one page, half of the edits ran out of
// attempts. So a server instance takes turns with itself: while one save of a
// document is on its way, the writes that arrive wait, and then go together as
// one save. The busier the document, the more each save carries.
//
// Only within one instance: two instances still race, and the loser's batch is
// tried again (doc-crdt.ts). The race is then between instances, not agents.

/**
 * Hands `run` the jobs waiting under a key, a batch at a time, one batch after
 * another. The first job of a quiet key runs at once, on its own. `run` settles
 * each job itself and must not reject.
 */
export class InTurn<J> {
  private readonly waiting = new Map<string, J[]>();

  constructor(
    private readonly run: (key: string, jobs: J[]) => Promise<void>,
    /** The most one batch takes, so nobody waits on an endless one. */
    private readonly most: number
  ) {}

  add(key: string, job: J): void {
    const line = this.waiting.get(key);
    if (line) {
      line.push(job);
      return;
    }
    this.waiting.set(key, [job]);
    void this.drain(key);
  }

  private async drain(key: string): Promise<void> {
    const line = this.waiting.get(key)!;
    try {
      while (line.length > 0) await this.run(key, line.splice(0, this.most));
    } finally {
      this.waiting.delete(key);
    }
  }
}

/**
 * `run` under a key, never twice at once: calls that arrive while it runs share
 * one more run after it. For work that only has to happen after the latest
 * call, such as saying that something changed.
 */
export class Shared {
  private readonly running = new Map<string, { now: Promise<void>; next: Promise<void> | null }>();

  run(key: string, work: () => Promise<void>): Promise<void> {
    const busy = this.running.get(key);
    if (busy) return (busy.next ??= busy.now.catch(() => undefined).then(() => this.start(key, work)));
    return this.start(key, work);
  }

  private start(key: string, work: () => Promise<void>): Promise<void> {
    const slot: { now: Promise<void>; next: Promise<void> | null } = { now: work(), next: null };
    this.running.set(key, slot);
    const done = () => {
      if (this.running.get(key) === slot && slot.next === null) this.running.delete(key);
    };
    slot.now.then(done, done);
    return slot.now;
  }
}
