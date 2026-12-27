"use client";

import { useEffect } from "react";
import { MAC_DOWNLOAD_URL } from "@markbase/shared/downloads";

/**
 * Starts the Mac download once the page is up. GitHub answers with an
 * attachment, so the browser saves the file and stays on this page.
 */
export function StartDownload() {
  useEffect(() => {
    // The delay lets the page paint first; the cleanup keeps it to one
    // download when React runs the effect twice in development.
    const timer = setTimeout(() => window.location.assign(MAC_DOWNLOAD_URL), 500);
    return () => clearTimeout(timer);
  }, []);
  return null;
}
