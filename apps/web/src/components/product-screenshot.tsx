"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { SITE_SCREENSHOT } from "@/lib/seo";

// The product screenshot. The page always loads the small still; with
// `animated` the loop, several times its size, is fetched once the page has
// loaded and the picture is on screen, and takes the still's place when it is
// whole. Its first frame is the still, so nothing jumps. A visitor who asks
// for less motion or less data keeps the still, and so does a slow connection.

/** Whether this visitor should get the loop at all. */
function wantsMotion(): boolean {
  // jsdom, which the page's tests run in, has neither of the two.
  if (typeof IntersectionObserver === "undefined" || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return false;
  const { connection } = navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } };
  return !connection?.saveData && !/2g|3g/.test(connection?.effectiveType ?? "");
}

export function ProductScreenshot({ alt, animated = false, sizes, className }: { alt: string; animated?: boolean; sizes: string; className: string }) {
  const picture = useRef<HTMLPictureElement>(null);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const still = picture.current?.querySelector("img");
    if (!animated || !still || !wantsMotion()) return;
    let gone = false;
    const seen = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      seen.disconnect();
      const loop = new window.Image();
      loop.src = SITE_SCREENSHOT.motionUrl;
      loop.decode().then(
        () => !gone && setPlaying(true),
        () => {}, // the still stays
      );
    });
    const watch = () => seen.observe(still);
    if (document.readyState === "complete") watch();
    else window.addEventListener("load", watch, { once: true });
    return () => {
      gone = true;
      window.removeEventListener("load", watch);
      seen.disconnect();
    };
  }, [animated]);

  return (
    <picture ref={picture}>
      {playing ? (
        <source key="loop" srcSet={SITE_SCREENSHOT.motionUrl} type="image/gif" />
      ) : (
        <source key="still" srcSet={SITE_SCREENSHOT.webp} sizes={sizes} type="image/webp" />
      )}
      {/* unoptimized: the <img> then carries the plain /welcome-doc.png
          address rather than an optimizer URL, so a crawler or an AI
          answer that picks the picture up gets one that stays valid. */}
      <Image
        src={SITE_SCREENSHOT.url}
        alt={alt}
        width={SITE_SCREENSHOT.width}
        height={SITE_SCREENSHOT.height}
        loading={animated ? "eager" : "lazy"}
        fetchPriority={animated ? "high" : "auto"}
        unoptimized
        className={className}
      />
    </picture>
  );
}
