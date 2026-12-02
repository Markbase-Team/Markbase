"use client";

import { useEffect, useState } from "react";
import { useDocsPorts } from "./ports";

/** The Markbase these documents live on: the page's origin in a browser, the
 *  instance the app talks to on desktop (see LinksPort.siteOrigin). */
export function useSiteOrigin(): string | null {
  const { links } = useDocsPorts();
  const [origin, setOrigin] = useState<string | null>(null);
  useEffect(() => {
    if (!links.siteOrigin) {
      setOrigin(window.location.origin);
      return;
    }
    let live = true;
    links.siteOrigin().then(
      (o) => live && setOrigin(o.replace(/\/+$/, "")),
      () => live && setOrigin(null)
    );
    return () => {
      live = false;
    };
  }, [links]);
  return origin;
}
