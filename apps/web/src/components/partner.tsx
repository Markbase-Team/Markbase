"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { parseSource, readSourceCookie } from "@markbase/shared/analytics/funnel/signup-source";
import { partnerOfUtm, type PartnerId } from "@markbase/shared/partners";
import { PartnerBanner } from "@markbase/ui/partner-banner";
import { usePartner } from "@markbase/ui/partner";

// The browser half of a partner link (see @markbase/shared/partners). Before
// sign-up the perk shows to a browser a partner's link brought here; after,
// the dashboard shows it to an account the partner sent.

/**
 * The partner that sent this browser: the link it is on now, or the one the
 * sign-up source cookie kept from an earlier page. Null until mounted, so the
 * server render and the first client render agree.
 */
export function useArrivedPartner(): PartnerId | null {
  const [partner, setPartner] = useState<PartnerId | null>(null);
  useEffect(() => {
    const here = partnerOfUtm(new URLSearchParams(window.location.search).get("utm_source"));
    setPartner(here ?? partnerOfUtm(parseSource(readSourceCookie(document.cookie))?.utm_source));
  }, []);
  return partner;
}

/** The perk across the top of the landing, with the way in beside it. */
export function PartnerLandingBanner() {
  const partner = useArrivedPartner();
  if (!partner) return null;
  return (
    <PartnerBanner
      partner={partner}
      action={
        <Link href="/signup" className="shrink-0 rounded-md bg-zinc-950 px-3 py-1.5 font-medium text-white hover:bg-zinc-800">
          Sign up
        </Link>
      }
    />
  );
}

/** The perk above sign-in and sign-up. */
export function PartnerAuthBanner() {
  const partner = useArrivedPartner();
  if (!partner) return null;
  return <PartnerBanner partner={partner} className="mb-6 rounded-lg" />;
}

export const PERK_DISMISSED_KEY = "mb_partner_banner_dismissed";

/** The perk in the dashboard, for an account a partner sent, until dismissed. */
export function PartnerPerkBanner() {
  const { partner } = usePartner();
  const [dismissed, setDismissed] = useState(true);
  useEffect(() => {
    try {
      setDismissed(window.localStorage.getItem(PERK_DISMISSED_KEY) === "1");
    } catch {
      setDismissed(false);
    }
  }, []);
  if (!partner || dismissed) return null;
  return (
    <PartnerBanner
      partner={partner}
      className="fixed bottom-4 left-1/2 z-40 w-[min(32rem,calc(100%-2rem))] -translate-x-1/2 rounded-lg shadow-lg"
      onDismiss={() => {
        setDismissed(true);
        try {
          window.localStorage.setItem(PERK_DISMISSED_KEY, "1");
        } catch {
          // Private mode: it comes back next visit, which is harmless.
        }
      }}
    />
  );
}
