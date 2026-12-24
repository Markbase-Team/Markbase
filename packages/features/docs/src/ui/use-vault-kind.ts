"use client";

import { useSyncExternalStore } from "react";
import type { VaultKind } from "@markbase/shared/docs";
import { peekGet, subscribeAppCache } from "@markbase/ui/app-cache";
import type { VaultMeta } from "./new-vault-modal";
import { VAULTS_URL } from "./vault-focus";

// What each vault was last said to be: the list is dropped from the cache when
// a vault is renamed or deleted, and the others did not change with it.
const known = new Map<string, VaultKind>();

/** Is this vault one person's or a team's? From the list of vaults the shell keeps, and personal until that has come. */
export function useVaultKind(vaultId: string | null): VaultKind {
  const read = (): VaultKind => {
    for (const v of peekGet<{ vaults?: VaultMeta[] }>(VAULTS_URL)?.vaults ?? []) known.set(v.id, v.kind ?? "personal");
    return (vaultId && known.get(vaultId)) || "personal";
  };
  return useSyncExternalStore(subscribeAppCache, read, () => "personal");
}
