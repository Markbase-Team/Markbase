"use client";

import type { ReactNode } from "react";
import { Gift, X } from "lucide-react";
import { formatRequestAllowance, PARTNERS, type PartnerId } from "@markbase/shared/partners";

// The strip that tells someone a partner sent them and what they get. The same
// strip shows on the partner's link page, on sign-up, and in the dashboard of
// an account the partner sent; only the action beside it differs.

export function partnerPerk(partner: PartnerId): string {
  return `Get up to ${formatRequestAllowance(partner)} free requests, and an extra $${PARTNERS[partner].extraDreamCredit} for dreams.`;
}

export function PartnerBanner({
  partner,
  action,
  onDismiss,
  className = "",
}: {
  partner: PartnerId;
  /** A link or button beside the message, such as "Sign up". */
  action?: ReactNode;
  /** Shown as a close button when given. */
  onDismiss?: () => void;
  /** Placement, from the caller: a strip on a page, or a floating card. */
  className?: string;
}) {
  const { name } = PARTNERS[partner];
  return (
    <div role="note" className={`flex items-center gap-3 bg-primary px-4 py-2.5 text-sm text-primary-foreground ${className}`}>
      <Gift className="size-4 shrink-0" aria-hidden />
      <p className="min-w-0 flex-1">
        <span className="font-semibold">For {name} members:</span> {partnerPerk(partner)}
      </p>
      {action}
      {onDismiss && (
        <button
          type="button"
          aria-label="Dismiss"
          onClick={onDismiss}
          className="rounded-md p-1 hover:bg-black/10"
        >
          <X className="size-4" />
        </button>
      )}
    </div>
  );
}
