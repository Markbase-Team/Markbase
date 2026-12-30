import { fetchWithTimeout } from "@markbase/shared/timeout-fetch";

// The one way this instance sends an email of its own: through SendGrid, with
// SENDGRID_API_KEY, from the address in MAIL_FROM. Without both it sends none,
// which is how a self-hosted instance starts. (Sign-up confirmations and
// password resets are Supabase Auth's, sent by its own settings.)

const SEND = "https://api.sendgrid.com/v3/mail/send";
const MAIL_TIMEOUT_MS = 10_000;

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/** Can this instance send email? */
export function mailIsOn(): boolean {
  return Boolean(process.env.SENDGRID_API_KEY && process.env.MAIL_FROM);
}

/** Send one email. Throws when SendGrid does not take it. */
export async function sendMail({ to, subject, text, html }: Mail): Promise<void> {
  const res = await fetchWithTimeout(SEND, {
    method: "POST",
    timeoutMs: MAIL_TIMEOUT_MS,
    headers: { Authorization: `Bearer ${process.env.SENDGRID_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      personalizations: [{ to: [{ email: to }] }],
      from: { email: process.env.MAIL_FROM, name: "Markbase" },
      subject,
      content: [
        { type: "text/plain", value: text },
        { type: "text/html", value: html },
      ],
      // A tracked link goes through SendGrid's servers, and the links we send let a person in.
      tracking_settings: { click_tracking: { enable: false, enable_text: false }, open_tracking: { enable: false } },
    }),
  });
  if (!res.ok) throw new Error(`SendGrid answered ${res.status}: ${(await res.text()).slice(0, 500)}`);
}
