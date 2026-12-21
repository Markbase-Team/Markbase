"use client";

import { useEffect, useState } from "react";
import type { MePartner } from "@markbase/shared/partners";
import { cachedGet, peekGet } from "./app-cache";

// The partner that sent the signed-in account (see @markbase/shared/partners),
// asked once per app lifetime. Until the answer comes, and if it never does,
// the account reads as from no partner: a perk shows late, never wrongly.

export const PARTNER_URL = "/api/v1/me/partner";

const NONE: MePartner = { partner: null, requestAllowance: null };

export function usePartner(): MePartner {
  const [me, setMe] = useState<MePartner>(() => peekGet<MePartner>(PARTNER_URL) ?? NONE);
  useEffect(() => {
    let live = true;
    cachedGet<MePartner>(PARTNER_URL)
      .then((d) => live && setMe({ partner: d.partner ?? null, requestAllowance: d.requestAllowance ?? null }))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  return me;
}
