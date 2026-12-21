"use client";

import { useEffect, useState } from "react";
import { isPhoneUserAgent } from "@markbase/shared/host";

/**
 * True on a phone (by its browser, not the window's width: a narrow window on
 * a computer is still a computer). False until mounted, so the server and the
 * first render agree.
 */
export function usePhone(): boolean {
  const [phone, setPhone] = useState(false);
  useEffect(() => {
    setPhone(isPhoneUserAgent(navigator.userAgent));
  }, []);
  return phone;
}
