"use client";

import { useEffect, useState } from "react";
import type { FlagName, MeFlags } from "@markbase/shared/flags";
import { cachedGet, peekGet } from "./app-cache";

// Whether a feature flag is on for the signed-in person (see
// @markbase/shared/flags). Asked once per app lifetime and shared by every
// caller, so a page with five gates makes one request. Until the answer comes,
// and if it never does, the flag reads as off: a flagged surface appears late
// rather than flashing up for someone who should not have it.

export const FLAGS_URL = "/api/v1/me/flags";

/** Every flag on for the signed-in person; empty until the answer comes. */
export function useFlags(): FlagName[] {
  const [flags, setFlags] = useState<FlagName[]>(() => peekGet<MeFlags>(FLAGS_URL)?.flags ?? []);
  useEffect(() => {
    let live = true;
    cachedGet<MeFlags>(FLAGS_URL)
      .then((d) => live && setFlags(d.flags ?? []))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  return flags;
}

export function useFlag(name: FlagName): boolean {
  return useFlags().includes(name);
}
