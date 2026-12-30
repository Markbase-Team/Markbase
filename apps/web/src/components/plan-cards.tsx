import type { ReactNode } from "react";
import Link from "next/link";
import { Check, Plus } from "lucide-react";
import { LIMITS_CONTACT } from "@markbase/shared/limits";
import type { PricingPlan } from "@markbase/shared/pricing";
import { buttonVariants } from "@markbase/ui/button";
import { cn } from "@markbase/ui/utils";

// The plans side by side: on the landing page and on /pricing.

export function PlanCards({ plans }: { plans: PricingPlan[] }) {
  return (
    <div className={cn("grid w-full gap-5 md:grid-cols-2", plans.length > 2 ? "lg:grid-cols-4 lg:gap-4" : "max-w-4xl")}>
      {plans.map((plan) => (
        <PlanCard key={plan.name} plan={plan} />
      ))}
    </div>
  );
}

function PlanCard({ plan }: { plan: PricingPlan }) {
  return (
    <section className="flex flex-col rounded-2xl border border-zinc-200 bg-zinc-50 p-6">
      <h3 className="font-semibold">{plan.name}</h3>
      <p className="mt-6 flex items-baseline gap-1">
        <span className="text-4xl font-semibold tracking-tight">${plan.price}</span>
        <span className="text-zinc-600">{plan.perPerson ? "/person/month" : "/month"}</span>
      </p>
      <p className="mt-2 text-sm text-zinc-600">{plan.summary}</p>
      <ul className="mt-6 mb-8 space-y-3 border-t border-zinc-200 pt-6 text-sm">
        {plan.adds && (
          <Item icon={<Plus className="size-3" />} mark="bg-primary text-primary-foreground">
            Everything in {plan.adds}
          </Item>
        )}
        {plan.includes.map((item) => (
          <Item key={item} icon={<Check className="size-3" />} mark="bg-zinc-200 text-zinc-700">
            {item}
          </Item>
        ))}
      </ul>
      <div className="mt-auto flex flex-col">
        {plan.price === 0 ? (
          <Link href="/signup" className={buttonVariants({ variant: "accent", size: "xl" })}>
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

function Item({ icon, mark, children }: { icon: ReactNode; mark: string; children: ReactNode }) {
  return (
    <li className="flex gap-2.5">
      <span className={cn("mt-0.5 grid size-4 shrink-0 place-items-center rounded-full", mark)} aria-hidden>
        {icon}
      </span>
      <span>{children}</span>
    </li>
  );
}
