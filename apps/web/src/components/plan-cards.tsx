import Link from "next/link";
import { Check } from "lucide-react";
import { LIMITS_CONTACT } from "@markbase/shared/limits";
import type { PricingPlan } from "@markbase/shared/pricing";
import { buttonVariants } from "@markbase/ui/button";
import { cn } from "@markbase/ui/utils";

// The plans side by side: on the landing page and on /pricing.

export function PlanCards({ plans, className }: { plans: PricingPlan[]; className?: string }) {
  return (
    <div className={cn("grid w-full max-w-4xl gap-6 md:grid-cols-2", className)}>
      {plans.map((plan) => (
        <PlanCard key={plan.name} plan={plan} />
      ))}
    </div>
  );
}

function PlanCard({ plan }: { plan: PricingPlan }) {
  return (
    <section className="flex flex-col rounded-2xl border border-zinc-200 bg-white p-6">
      <h3 className="text-lg font-semibold">{plan.name}</h3>
      <p className="mt-3 flex items-baseline gap-1.5">
        <span className="text-4xl font-semibold tracking-tight">${plan.price}</span>
        {plan.price > 0 && <span className="text-zinc-600">a month</span>}
      </p>
      <p className="mt-3 text-sm text-zinc-600">{plan.summary}</p>
      <ul className="mt-6 mb-8 space-y-2.5 text-sm">
        {plan.includes.map((item) => (
          <li key={item} className="flex gap-2.5">
            <Check className="mt-0.5 size-4 shrink-0" aria-hidden />
            {item}
          </li>
        ))}
      </ul>
      <div className="mt-auto flex flex-col">
        {plan.price === 0 ? (
          <Link href="/login" className={buttonVariants({ variant: "accent", size: "xl" })}>
            Get started
          </Link>
        ) : (
          // Nobody can pay online yet, so a paid plan's button writes to us.
          <a
            href={`mailto:${LIMITS_CONTACT}?subject=${encodeURIComponent(`Markbase ${plan.name} plan`)}`}
            className={cn(buttonVariants({ variant: "outline", size: "xl" }))}
          >
            Contact us
          </a>
        )}
      </div>
    </section>
  );
}
