import { headers } from "next/headers";
import Link from "next/link";
import { DOWNLOAD_PAGE, MAC_DOWNLOAD_URL, MAC_FIRST_OPEN_NOTE } from "@markbase/shared/downloads";
import { isPhoneUserAgent } from "@markbase/shared/host";
import { CommunityCards } from "@/components/community-links";
import { SiteFooter } from "@/components/site-footer";
import { SITE_PRIMARY_BTN, SiteHeader } from "@/components/site-header";
import { pageMetadata } from "@/lib/seo";
import { StartDownload } from "./start-download";

// Where the site's download buttons lead: it starts the download, then shows
// where to find us while the file arrives. A phone cannot open the Mac app,
// so there it starts nothing and offers the web app.

export const metadata = {
  ...pageMetadata({
    path: DOWNLOAD_PAGE,
    title: "Download — Markbase",
    description: "Download Markbase for Mac, and join the community.",
  }),
  // Opening it starts a download, which is not what a search result should do.
  robots: { index: false },
};

const LINK = "font-medium text-zinc-900 underline underline-offset-4";

export default async function DownloadPage() {
  const phone = isPhoneUserAgent((await headers()).get("user-agent"));
  return (
    <div className="flex min-h-svh flex-col bg-white text-zinc-900">
      <SiteHeader />
      <main className="mx-auto w-full max-w-3xl flex-1 px-6 py-16 text-center md:py-20">
        <h1 className="text-3xl font-semibold tracking-tight text-balance md:text-5xl">
          {phone ? "Markbase for Mac needs a Mac" : "Thanks for downloading Markbase!"}
        </h1>
        {phone ? (
          <>
            <p className="mt-4 text-zinc-600">You can use Markbase in your browser on this phone.</p>
            <Link href="/signup" className={`${SITE_PRIMARY_BTN} mt-6`}>
              Get started
            </Link>
          </>
        ) : (
          <>
            <StartDownload />
            <p className="mt-4 text-zinc-600">
              Click{" "}
              <a href={MAC_DOWNLOAD_URL} className={LINK}>
                here
              </a>{" "}
              if your download hasn&apos;t started.
            </p>
            {MAC_FIRST_OPEN_NOTE && <p className="mt-2 text-sm text-zinc-500">{MAC_FIRST_OPEN_NOTE}</p>}
          </>
        )}
        <h2 className="mt-14 mb-5 text-lg font-semibold">Join the community</h2>
        <CommunityCards />
      </main>
      <SiteFooter />
    </div>
  );
}
