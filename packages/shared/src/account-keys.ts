import type { KeyCapability } from "./auth";

// The API keys of an account, as its owner sees them (GET /api/v1/me/keys):
// the ones made by hand and the ones agents connected with. A key the apps
// sign in with is not one of them.

export interface AccountKey {
  id: string;
  name: string;
  /** How the key begins, to tell it from another. The key itself is shown once, when it is made. */
  key_prefix: string;
  last_used_at: string | null;
  created_at: string;
  access: KeyCapability;
}

export interface MeKeys {
  keys: AccountKey[];
}

/** How many API requests the account's keys made (GET /api/v1/me/usage), without those of our own apps. */
export interface MeUsage {
  /** Each of the last days, the oldest first, in UTC ("2026-12-28"). */
  days: { day: string; calls: number }[];
  /** The same requests by the id of their key, for the keys that made any. */
  keys: Record<string, number>;
}

/** The first day they were counted. */
export const API_CALLS_COUNTED_FROM = "2026-12-28";

/** The last 30 days in UTC, today's last. */
export function lastDays(now: number): string[] {
  return Array.from({ length: 30 }, (_, i) => new Date(now - (29 - i) * 86_400_000).toISOString().slice(0, 10));
}

/** What a key may do to documents, in a few words. */
export const ACCESS_WORDS: Readonly<Record<KeyCapability, string>> = {
  owner: "Full access",
  editor: "Can edit",
  commenter: "Can comment",
  viewer: "Can view",
};
