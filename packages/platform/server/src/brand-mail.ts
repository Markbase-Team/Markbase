import { COMMUNITY_LINKS, type CommunityId } from "@markbase/shared/community";
import { escapeHtml } from "@markbase/shared/escape-html";
import { DEFAULT_APP_URL } from "@markbase/shared/instance";

// How an email from Markbase looks: the logo, a large title, a few lines, one
// lime button, then where to find us and who sent it. The same as the ones
// made in SendGrid ("Confirm your email address" and the newsletters), so a
// change there is made here too. Written in tables and inline styles, which is
// what mail apps draw. The images are in apps/web/public/email.

const TEXT = "#101114";
const QUIET = "#55585f";
const FAINT = "#6b6e76";
const LIME = "#e5ff6e";

/** The community icons in the order they stand, and how wide each is drawn. */
const ICONS: [CommunityId, number][] = [["discord", 22], ["x", 19], ["reddit", 22], ["github", 22]];

export interface BrandMail {
  /** What the inbox shows after the subject. */
  preview: string;
  title: string;
  /** The paragraph under the title, as HTML: whoever writes it escapes what people typed. */
  bodyHtml: string;
  button: { label: string; url: string };
  /** A quieter line under the button. */
  note: string;
  /** Why this person is getting it. */
  reason: string;
}

/** The email as HTML. The images and the button's page are on the same instance. */
export function brandMail({ preview, title, bodyHtml, button, note, reason }: BrandMail): string {
  const { origin } = new URL(button.url);
  // A team's own instance has neither our community nor our address.
  const hosted = origin === DEFAULT_APP_URL;
  const e = escapeHtml;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${e(title)}</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
</head>
<body style="margin:0;padding:0;background:#ffffff;">
<div style="display:none;max-height:0;overflow:hidden;">${e(preview)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#ffffff;"><tr><td align="center" style="padding:28px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;font-family:'DM Sans',-apple-system,'Segoe UI',Helvetica,Arial,sans-serif;color:${TEXT};font-size:17px;line-height:1.55;">
<tr><td style="padding:0 8px 18px;font-size:20px;font-weight:700;"><img src="${origin}/email/logo.png" width="32" height="32" alt="" style="vertical-align:middle;margin-right:8px;">Markbase</td></tr>
<tr><td style="background:#ffffff;padding:8px 8px 32px;">
<h1 style="margin:0 0 16px;font-size:34px;line-height:1.1;font-weight:800;">${e(title)}</h1>
<p style="margin:0 0 24px;">${bodyHtml}</p>
<a href="${e(button.url)}" style="display:inline-block;background:${LIME};border:1px solid ${LIME};border-radius:10px;padding:14px 24px;color:${TEXT};font-weight:700;text-decoration:none;">${e(button.label)}</a>
<p style="margin:24px 0 0;font-size:15px;color:${QUIET};">${e(note)}</p>
</td></tr>
${hosted ? community(origin) : ""}<tr><td style="padding:28px 8px 8px;font-size:13px;line-height:1.6;color:${FAINT};text-align:center;">${e(reason)}${hosted ? "<br>Markbase, by Shumbird Inc., 251 Little Falls Drive, Wilmington, DE 19808" : ""}</td></tr>
</table></td></tr></table>
</body></html>`;
}

function community(origin: string): string {
  const icons = ICONS.flatMap(([id, width]) =>
    COMMUNITY_LINKS.filter((l) => l.id === id).map(
      ({ name, href }) =>
        `<td style="padding:0 14px;"><a href="${href}" title="${name}"><img src="${origin}/email/${id}.png" width="${width}" height="${width}" alt="${name}" style="display:block;border:0;"></a></td>`
    )
  );
  return `<tr><td align="center" style="border-top:1px solid #e3e4e8;padding:28px 8px 0;">
<p style="margin:0 0 16px;font-size:15px;color:${QUIET};">Come say hi</p>
<table role="presentation" cellpadding="0" cellspacing="0"><tr>${icons.join("")}</tr></table>
</td></tr>
`;
}
