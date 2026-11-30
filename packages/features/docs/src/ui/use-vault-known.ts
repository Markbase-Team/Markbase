"use client";

// What a vault's connections have brought in (GET /vaults/:id/known): the
// repository its GitHub connection names, the paths its code changes touched,
// the services its incidents named. The Properties panel offers these under
// `covers` and `service`, so a person picks what the tools already said
// rather than typing it from memory. Asked once per open document; a vault
// with no connection, or a document outside any vault, offers nothing.

import { useEffect, useState } from "react";
import { api } from "@markbase/shared/api-client";

export interface VaultKnown {
  repository: string | null;
  paths: string[];
  services: string[];
}

export const NOTHING_KNOWN: VaultKnown = { repository: null, paths: [], services: [] };

export function useVaultKnown(vaultId: string | null | undefined): VaultKnown {
  const [known, setKnown] = useState<VaultKnown>(NOTHING_KNOWN);
  useEffect(() => {
    setKnown(NOTHING_KNOWN);
    if (!vaultId) return;
    let live = true;
    api
      .json<VaultKnown>(`/api/v1/vaults/${encodeURIComponent(vaultId)}/known`, { cache: "no-store" })
      .then((k) => live && setKnown({ repository: k.repository ?? null, paths: k.paths ?? [], services: k.services ?? [] }))
      // Refused (a guest, a member of nothing in it) or offline: nothing to offer, which is no worse than before.
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [vaultId]);
  return known;
}
