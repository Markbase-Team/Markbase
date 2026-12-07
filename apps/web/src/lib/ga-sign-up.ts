import { GA_SIGN_UP_COOKIE, GA_SIGN_UP_MAX_AGE } from "@markbase/shared/analytics/ga";

/** The part of a response's cookie store this needs. */
export interface CookieSetter {
  set(name: string, value: string, options: { path: string; maxAge: number; sameSite: "lax"; secure: boolean; httpOnly: false }): void;
}

/**
 * Leave a new account's sign-up for the page to report to Google Analytics
 * (@markbase/shared/analytics/ga): a cookie the page can read, kept a day.
 */
export function leaveSignUpForAnalytics(cookies: CookieSetter, method: string, secure: boolean): void {
  cookies.set(GA_SIGN_UP_COOKIE, method, { path: "/", maxAge: GA_SIGN_UP_MAX_AGE, sameSite: "lax", secure, httpOnly: false });
}
