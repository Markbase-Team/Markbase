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

/** What a key may do to documents, in a few words. */
export const ACCESS_WORDS: Readonly<Record<KeyCapability, string>> = {
  owner: "Full access",
  editor: "Can edit",
  commenter: "Can comment",
  viewer: "Can view",
};
