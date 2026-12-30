import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { FREE_LIMITS } from "@markbase/shared/limits";
import { SITE_PRIMARY_BTN } from "@/components/site-header";

// The way in at the end of a public page: one headline, what is free, and the
// button to sign up. A page whose subject has a better headline passes its own.

export function SignupCard({ title = "Write with your agents in one document" }: { title?: string }) {
  return (
    <section className="flex flex-wrap items-center justify-between gap-6 rounded-[28px] bg-primary/25 p-8 sm:p-10">
      <div className="min-w-0 flex-[1_1_20rem]">
        <h2 className="text-[28px] leading-tight font-bold tracking-tight text-balance">{title}</h2>
        <p className="mt-2 text-base text-zinc-700">
          Your first {FREE_LIMITS.documents} documents are free. Works with the agent you already use.
        </p>
      </div>
      <Link href="/signup" className={SITE_PRIMARY_BTN}>
        Get started <ArrowRight className="size-4" />
      </Link>
    </section>
  );
}
