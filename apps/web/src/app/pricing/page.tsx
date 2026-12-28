import Link from "next/link";
import { Check } from "lucide-react";
import { FREE_LIMITS, LIMITS_CONTACT, PRICING_PAGE } from "@markbase/shared/limits";
import { FREE_PLAN, PLATFORM_PLAN, type PricingPlan } from "@markbase/shared/pricing";
import { buttonVariants } from "@markbase/ui/button";
import { cn } from "@markbase/ui/utils";
import { SiteFooter } from "@/components/site-footer";
import { SITE_PRIMARY_BTN, SiteHeader } from "@/components/site-header";
import { pageMetadata } from "@/lib/seo";

const LEDE = `Free for up to ${FREE_LIMITS.documents} documents. $${PLATFORM_PLAN.price} a month when you need more.`;

export const metadata = pageMetadata({
  path: PRICING_PAGE,
  title: "Pricing — Markbase",
  description: `What Markbase costs. ${LEDE}`,
});

// Nobody can pay online yet, so the paid plan's button writes to us.
const ASK_FOR_PLATFORM = `mailto:${LIMITS_CONTACT}?subject=${encodeURIComponent(`Markbase ${PLATFORM_PLAN.name} plan`)}`;

const link = "font-medium text-zinc-900 underline decoration-[#c7e600] decoration-2 underline-offset-4 hover:decoration-zinc-900";

const QUESTIONS = [
  {
    q: "Which documents count?",
    a: "The ones in vaults you own, whoever wrote them. Documents in the trash don't count, and neither do ones that other people share with you.",
  },
  {
    q: `What happens when I reach ${FREE_LIMITS.documents}?`,
    a: "You can't add another until you make room or change plan. Everything you already have stays readable, editable and in sync.",
  },
  {
    q: `How do I get ${PLATFORM_PLAN.name}?`,
    a: (
      <>
        Email{" "}
        <a href={ASK_FOR_PLATFORM} className={link}>
          {LIMITS_CONTACT}
        </a>{" "}
        from the address you sign in with, and we&apos;ll set up your account. You can&apos;t pay online yet.
      </>
    ),
  },
  {
    q: "Can I run it myself?",
    a: (
      <>
        Yes. Markbase is open source, and your own instance has none of these limits. See{" "}
        <Link href="/docs/self-hosting" className={link}>
          Self-hosting
        </Link>
        .
      </>
    ),
  },
];

export default function PricingPage() {
  return (
    <div className="flex min-h-svh flex-col bg-white text-zinc-900">
      <SiteHeader />
      <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-16">
        <h1 className="text-4xl font-semibold tracking-tight">Pricing</h1>
        <p className="mt-3 text-lg text-zinc-600">{LEDE}</p>
        <div className="mt-10 grid max-w-4xl gap-6 md:grid-cols-2">
          <PlanCard plan={FREE_PLAN}>
            <Link href="/login" className={SITE_PRIMARY_BTN}>
              Get started
            </Link>
          </PlanCard>
          <PlanCard plan={PLATFORM_PLAN}>
            <a href={ASK_FOR_PLATFORM} className={cn(buttonVariants({ variant: "outline", size: "xl" }))}>
              Contact us
            </a>
          </PlanCard>
        </div>
        <dl className="mt-16 grid max-w-4xl gap-x-6 gap-y-8 md:grid-cols-2">
          {QUESTIONS.map(({ q, a }) => (
            <div key={q}>
              <dt className="font-semibold">{q}</dt>
              <dd className="mt-1.5 text-sm leading-relaxed text-zinc-600">{a}</dd>
            </div>
          ))}
        </dl>
      </main>
      <SiteFooter />
    </div>
  );
}

function PlanCard({ plan, children }: { plan: PricingPlan; children: React.ReactNode }) {
  return (
    <section className="flex flex-col rounded-2xl border border-zinc-200 p-6">
      <h2 className="text-lg font-semibold">{plan.name}</h2>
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
      <div className="mt-auto flex flex-col">{children}</div>
    </section>
  );
}
