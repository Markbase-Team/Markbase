"use client";

import { useEffect, useState } from "react";
import type { DreamRuns } from "@markbase/shared/docs";
import { cachedGet } from "@markbase/ui/app-cache";
import { isSharedScope } from "./scope";

/** Where a vault's runs answer, or one of them. */
export const dreamRunsPath = (vaultId: string, run?: string): string => `/api/v1/vaults/${encodeURIComponent(vaultId)}/runs${run ? `/${encodeURIComponent(run)}` : ""}`;

/** Where its owner says whether it runs by itself. */
export const dreamSettingsPath = (vaultId: string): string => `/api/v1/vaults/${encodeURIComponent(vaultId)}/dream-settings`;

/** Does this vault have a dream? Asked once per vault; false until answered, and for no vault or someone else's. */
export function useHasDream(vaultId: string | null): boolean {
  const [found, setFound] = useState<string | null>(null);
  useEffect(() => {
    if (!vaultId || isSharedScope(vaultId)) return;
    let live = true;
    cachedGet<DreamRuns>(dreamRunsPath(vaultId))
      .then((d) => live && d.available && setFound(vaultId))
      // Asked again the next time the vault is shown.
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [vaultId]);
  return found !== null && found === vaultId;
}

/** Can a dream be started in this vault: does its owner have dreams? Null until answered; false for no vault, and when nobody answers. */
export function useStartsDreams(vaultId: string | null): boolean | null {
  const [answer, setAnswer] = useState<{ vaultId: string; starts: boolean } | null>(null);
  const none = !vaultId || isSharedScope(vaultId);
  useEffect(() => {
    if (none) return;
    let live = true;
    cachedGet<DreamRuns>(dreamRunsPath(vaultId))
      .then((d) => live && setAnswer({ vaultId, starts: d.starts }))
      .catch(() => live && setAnswer({ vaultId, starts: false }));
    return () => {
      live = false;
    };
  }, [vaultId, none]);
  if (none) return false;
  return answer?.vaultId === vaultId ? answer.starts : null;
}
