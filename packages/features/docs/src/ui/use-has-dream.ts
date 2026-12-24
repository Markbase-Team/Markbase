"use client";

import { useEffect, useState } from "react";
import type { VaultDream } from "@markbase/shared/docs";
import { cachedGet } from "@markbase/ui/app-cache";
import { isSharedScope } from "./scope";

/** Where a vault's dream answers. */
export const vaultDreamPath = (vaultId: string): string => `/api/v1/vaults/${encodeURIComponent(vaultId)}/dream`;

/** Does this vault have a dream? Asked once per vault; false until answered, and for no vault or someone else's. */
export function useHasDream(vaultId: string | null): boolean {
  const [found, setFound] = useState<string | null>(null);
  useEffect(() => {
    if (!vaultId || isSharedScope(vaultId)) return;
    let live = true;
    cachedGet<VaultDream>(vaultDreamPath(vaultId))
      .then((d) => live && d.available && setFound(vaultId))
      // Asked again the next time the vault is shown.
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [vaultId]);
  return found !== null && found === vaultId;
}
