"use client";

import Script from "next/script";
import { useEffect, useState } from "react";
import { decideForThisPage } from "@/lib/analytics-opt-out";

/** Google Analytics (gtag.js), only for real visitors to markbase.so (lib/analytics-opt-out.ts). */
export function GoogleAnalytics({ id }: { id: string }) {
  const [track, setTrack] = useState(false);
  useEffect(() => setTrack(decideForThisPage()), []);
  if (!track) return null;
  // lazyOnload (not afterInteractive) so the ~160KB script loads during
  // browser idle and does not compete with the LCP hero image for early
  // bandwidth. Config still buffers via dataLayer and fires on load.
  return (
    <>
      <Script src={`https://www.googletagmanager.com/gtag/js?id=${id}`} strategy="lazyOnload" />
      <Script id="gtag-init" strategy="lazyOnload">
        {`
          window.dataLayer = window.dataLayer || [];
          function gtag(){dataLayer.push(arguments);}
          gtag('js', new Date());
          gtag('config', '${id}');
        `}
      </Script>
    </>
  );
}
