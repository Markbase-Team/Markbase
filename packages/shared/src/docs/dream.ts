// What the app is told about the dream: Zeroth reading a vault's
// Knowledge folder and keeping files of its own about what is in it. The server answers these
// (@markbase/docs handlers/dream.ts), the app shows them.

/** How a vault's dream is going. */
export type DreamStatus =
  | { state: "never" }
  | { state: "running"; startedAt: string | null; progress: { stage: "dream" | "lint" | "check"; done: number; total: number } | null }
  | { state: "idle"; finishedAt: string | null; error: string | null };

/** A vault's dream. Not available: this instance has no Zeroth. */
export type VaultDream = { available: false } | ({ available: true } & DreamStatus);

/** One document's part in the dream: written by it, or read by it when its path is in Knowledge. */
export type DocDream = { available: false } | { available: true; written: boolean; path: string };
