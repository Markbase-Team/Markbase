import Link from "next/link";
import { FREE_LIMITS, LIMITS_CONTACT, PRICING_PAGE } from "@markbase/shared/limits";
import { PRICING_LINE } from "@markbase/shared/pricing";
import { PlanCards } from "@/components/plan-cards";
import { PlanTable } from "@/components/plan-table";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { plansToShow } from "@/lib/plans";
import { pageMetadata } from "@/lib/seo";

export const metadata = pageMetadata({
  path: PRICING_PAGE,
  title: "Pricing — Markbase",
  description: `What Markbase costs. ${PRICING_LINE}`,
});

const link = "font-medium text-zinc-900 underline decoration-[#c7e600] decoration-2 underline-offset-4 hover:decoration-zinc-900";

const DREAM_QUESTIONS = [
  {
    q: "What is a dream?",
    a: "It reads what changed in your vault, writes clear pages that link to their sources, and marks what's out of date for you to accept or reject.",
  },
  {
    q: "What is a dreamed doc?",
    a: "A document that is new, or has changed since the last dream. One that stayed the same isn't counted again. On Team, everyone's docs go into one pool that the whole team shares.",
  },
];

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
    q: "How do I get a paid plan?",
    a: (
      <>
        Email{" "}
        <a href={`mailto:${LIMITS_CONTACT}`} className={link}>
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

export default async function PricingPage() {
  const { plans, comparison } = await plansToShow();
  return (
    <div className="flex min-h-svh flex-col bg-white text-zinc-900">
      <SiteHeader />
      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col items-center px-6 py-16 md:py-20">
        <h1 className="text-4xl font-semibold tracking-tight md:text-5xl">Pricing</h1>
        <p className="mt-4 mb-12 text-center text-lg text-zinc-600">{PRICING_LINE}</p>
        <h2 className="sr-only">Plans</h2>
        <PlanCards plans={plans} />
        {comparison && (
          <>
            <h2 className="mt-24 mb-8 text-2xl font-semibold tracking-tight">Compare the plans</h2>
            <PlanTable plans={plans} rows={comparison} />
          </>
        )}
        <dl className="mt-16 grid w-full max-w-4xl gap-x-6 gap-y-8 md:grid-cols-2">
          {(comparison ? [...DREAM_QUESTIONS, ...QUESTIONS] : QUESTIONS).map(({ q, a }) => (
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
