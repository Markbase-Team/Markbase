"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { DreamCredit, DreamSpending } from "@markbase/shared/docs";
import { FREE_LIMITS } from "@markbase/shared/limits";
import { refreshGet } from "@markbase/ui/app-cache";
import { cn } from "@markbase/ui/utils";

// An account's credit for dreams, in the same words wherever it shows: the
// Dream window, the sidebar and Settings. Dreams are the only thing in
// Markbase that costs money, so every place that names a price says so.

const DAY_MS = 24 * 60 * 60_000;
/** Nearly gone: less than this part of it is left, or less than two days. */
const LOW = 0.2;

export const ONLY_DREAMS_COST = `Markbase is free for up to ${FREE_LIMITS.documents} documents. Only dreams use credit.`;

export const dollars = (amount: number): string => `$${amount.toFixed(2)}`;

const dayOf = (at: Date) => at.toLocaleDateString(undefined, { month: "long", day: "numeric" });

/** "January 4", and to the minute once that is today or tomorrow. */
export function endsWhen(endsAt: string, now = new Date()): string {
  const end = new Date(endsAt);
  const time = end.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  if (end.toDateString() === now.toDateString()) return `today at ${time}`;
  if (end.toDateString() === tomorrow.toDateString()) return `tomorrow at ${time}`;
  return dayOf(end);
}

export const endsLine = (endsAt: string, now?: Date): string => `Ends ${endsWhen(endsAt, now)}`;

/** What an offer of a first dream says of its price. */
export function offerLine({ left, total, ends_at }: DreamCredit, now?: Date): string {
  const amount = left < total ? `${dollars(left)} free credit left` : `${dollars(total).replace(/\.00$/, "")} free`;
  return `${amount} until ${endsWhen(ends_at, now)}.`;
}

const endsSoon = (endsAt: string, now: Date) => new Date(endsAt).getTime() - now.getTime() < 2 * DAY_MS;

/** Is it open, and nearly gone or over? */
export const isLow = ({ state, left, total, ends_at }: DreamCredit, now = new Date()): boolean =>
  state === "open" && (left < total * LOW || endsSoon(ends_at, now));

/** What is left in a few words, for the sidebar. Null when there is nothing to spend. */
export function creditTag(credit: DreamCredit, now = new Date()): string | null {
  if (credit.state !== "open") return null;
  return endsSoon(credit.ends_at, now) ? endsLine(credit.ends_at, now).replace(/ at .*/, "") : `${dollars(credit.left)} left`;
}

/** Why no dream can start, and what that does not touch. */
export function spentWords({ state, left, ends_at }: DreamCredit): { title: string; text: string } {
  const stays = "You can't add more yet. Your documents and the pages your dreams wrote are all still here.";
  if (state === "over") return { title: `Your free credit ended on ${dayOf(new Date(ends_at))}`, text: stays };
  return { title: "Your free credit is used up", text: `${left >= 0.01 ? `The ${dollars(left)} left is too little for another dream. ` : ""}${stays}` };
}

/** A part of a whole, 0 to 1: what is left of a credit, how far a dream is. */
export function Bar({ part }: { part: number }) {
  return (
    <div className="h-1.5 overflow-hidden rounded-full bg-foreground/10" aria-hidden>
      <div className="h-full rounded-full bg-foreground/75 transition-[width]" style={{ width: `${Math.min(1, part) * 100}%` }} />
    </div>
  );
}

/** The credit: how much is left, until when, and that nothing else costs money. */
export function CreditCard({ credit, note }: { credit: DreamCredit; /** One more line, about this place. */ note?: string }) {
  const spent = credit.state !== "open" ? spentWords(credit) : null;
  const low = isLow(credit);
  return (
    <section className="space-y-2.5 rounded-lg border bg-muted/50 p-3.5 text-sm" data-testid="dream-credit" aria-label="Dream credit">
      {spent ? (
        <div className="space-y-1">
          <p className="font-medium">{spent.title}</p>
          <p className="text-muted-foreground">{spent.text}</p>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <p>
              <span className="text-base font-semibold tabular-nums">{dollars(credit.left)}</span>{" "}
              <span className="text-muted-foreground">{credit.left < credit.total ? `left of ${dollars(credit.total)} free credit` : "free credit"}</span>
            </p>
            <p className={cn(low ? "font-medium" : "text-muted-foreground")}>{endsLine(credit.ends_at)}</p>
          </div>
          <Bar part={credit.total > 0 ? credit.left / credit.total : 0} />
        </>
      )}
      <p className="text-muted-foreground">
        {ONLY_DREAMS_COST}
        {note && ` ${note}`}
      </p>
    </section>
  );
}

export const SPENDING_URL = "/api/v1/me/dream-credit";

/** The account's credit and what each dream took from it. Null until answered, and if nobody answers. */
function useDreamSpending(): DreamSpending | null {
  const [spending, setSpending] = useState<DreamSpending | null>(null);
  useEffect(() => {
    let live = true;
    refreshGet<DreamSpending>(SPENDING_URL)
      .then((s) => live && setSpending(s))
      // Asked again the next time it is shown.
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  return spending;
}

/** The credit, and what each dream took from it: in Settings, and on the Developer page. Nothing where there is none. */
export function DreamCreditSettings({ heading = <h3 className="text-sm font-semibold">Dream credit</h3> }: { heading?: ReactNode }) {
  const spending = useDreamSpending();
  if (!spending?.credit) return null;
  return (
    <section className="space-y-2.5" data-testid="dream-credit-settings">
      {heading}
      <CreditCard credit={spending.credit} />
      {spending.dreams.length > 0 && (
        <ul className="quiet-scrollbar max-h-44 overflow-y-auto text-sm">
          {spending.dreams.map((d) => (
            <li key={d.id} className="flex items-baseline gap-3 border-b py-2 last:border-b-0">
              <span className="min-w-0 flex-1 truncate">{d.vault ?? "A deleted vault"}</span>
              <span className="shrink-0 text-muted-foreground">{d.status === "running" ? "Dreaming now" : dayOf(new Date(d.started_at))}</span>
              <span className="w-14 shrink-0 text-right tabular-nums">{dollars(d.charged)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
