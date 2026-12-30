import Image from "next/image";
import Link from "next/link";
import { DOWNLOAD_PAGE } from "@markbase/shared/downloads";
import { PRICING_PAGE } from "@markbase/shared/limits";
import { CommunityIcons } from "@/components/community-links";
import { StayInTouchForm } from "@/components/stay-in-touch";
import { comparisonLinks } from "@/lib/comparisons";
import { LISTINGS, joinerBefore } from "@/lib/listings";
import { SITE_TAGLINE } from "@/lib/seo";

// The site's one footer: the landing, the blog, the docs and the contact page
// all end with it, so they end the same way. The brand line with the community
// links, the Product, Compare and Company links, and the Stay in touch form,
// which `/#stay-in-touch` scrolls to. Set apart from the page by its tint rather than a rule.

const PRODUCT: [string, string][] = [
  ["Docs", "/docs"],
  ["Pricing", PRICING_PAGE],
  ["Releases", "/releases"],
  ["Blog", "/blog"],
  ["Mac app", DOWNLOAD_PAGE],
  ["Get started", "/signup"],
];

const COMPANY: [string, string][] = [
  ["Contact", "/contact"],
  ["Privacy", "/privacy-policy"],
  ["Terms", "/terms"],
];

export function SiteFooter() {
  return (
    <footer className="bg-zinc-50 px-6 py-14">
      <div className="mx-auto max-w-6xl">
        <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-[1.5fr_1fr_1fr_1fr_1.5fr]">
          <div>
            <div className="flex items-center gap-2">
              <Image src="/markbase-logo.png" alt="" width={24} height={24} className="size-6 object-contain" />
              <span className="text-base font-semibold">Markbase</span>
            </div>
            <p className="mt-3 max-w-xs text-sm text-zinc-600">
              {SITE_TAGLINE}
            </p>
            <a href="mailto:hello@markbase.so" className="mt-3 block text-sm text-zinc-600 hover:text-zinc-900">
              hello@markbase.so
            </a>
            <CommunityIcons />
          </div>
          <FooterCol title="Product" links={PRODUCT} />
          <FooterCol title="Compare" links={comparisonLinks()} />
          <FooterCol title="Company" links={COMPANY} />
          <div id="stay-in-touch" className="scroll-mt-24">
            <div className="text-sm font-semibold text-zinc-900">Stay in touch</div>
            <p className="mt-2 max-w-xs text-sm text-zinc-600">
              Product updates and early access. No spam, just a note when something ships.
            </p>
            <div className="mt-3 w-full max-w-sm">
              <StayInTouchForm />
            </div>
          </div>
        </div>
        <div className="mt-12 flex flex-wrap items-center justify-between gap-3 text-sm text-zinc-500">
          <span>© {new Date().getFullYear()} Markbase. All rights reserved.</span>
          <span>
            Listed on{" "}
            {LISTINGS.map(([label, href], i) => (
              <span key={label}>
                {joinerBefore(i, LISTINGS.length)}
                <a href={href} className="underline-offset-2 transition hover:text-zinc-900 hover:underline">
                  {label}
                </a>
              </span>
            ))}
          </span>
        </div>
      </div>
    </footer>
  );
}

/** One column of links; a link off the site is a plain anchor. */
function FooterCol({ title, links }: { title: string; links: [string, string][] }) {
  const style = "text-sm text-zinc-600 transition hover:text-zinc-900";
  return (
    <div>
      <div className="text-sm font-semibold text-zinc-900">{title}</div>
      <ul className="mt-3 space-y-2">
        {links.map(([label, href]) => (
          <li key={label}>
            {href.startsWith("/") ? (
              <Link href={href} className={style}>
                {label}
              </Link>
            ) : (
              <a href={href} className={style}>
                {label}
              </a>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
