// The links in the emails Supabase sends for us: a sign-up to confirm, a
// password to reset. They all land on /auth/callback, which signs the person in
// and goes on to `next`.

/** Where someone who asked for a new password chooses it. */
export const RESET_PASSWORD_PATH = "/reset-password";

/** The address an emailed link comes back to: signed in, on the page asked for. */
export function emailLinkRedirect(next: string): string {
  return `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`;
}

/** The kinds of token hash /auth/callback takes. Any other is the desktop app's magic link. */
export type EmailLinkType = "email" | "recovery" | "magiclink";

export function emailLinkType(type: string | null): EmailLinkType {
  return type === "email" || type === "recovery" ? type : "magiclink";
}
