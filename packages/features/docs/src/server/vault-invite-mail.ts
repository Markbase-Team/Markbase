import { mailIsOn, sendMail } from "@markbase/server/mail";
import { supabase } from "@markbase/server/supabase";
import { escapeHtml } from "@markbase/shared/docs/html";
import { logFailure } from "@markbase/shared/failure";
import { ownerDisplayName } from "./owner-name";
import type { VaultInvite } from "./vault-team";

// The email that tells a person they are invited to a vault, with the link
// that lets them in.

/** Invites one person may mail in a day, and all of them to one address. Past either, the link is theirs to send. */
const PER_SENDER = 20;
const PER_ADDRESS = 3;
/** A name in the email is on one line, and no longer than this. */
const NAME_MAX = 60;

const oneLine = (name: string): string => {
  const line = name.replace(/[\s\p{Cc}]+/gu, " ").trim();
  return line.length > NAME_MAX ? `${line.slice(0, NAME_MAX - 1)}…` : line;
};

/** What the email says. Both names are people's own words: escaped, and cut short. */
export function inviteMail(inviter: string, vault: string, email: string, url: string): { subject: string; text: string; html: string } {
  const [who, what] = [oneLine(inviter), oneLine(vault)];
  const how = `Sign in as ${email} to open it. The link works for 14 days.`;
  const ignore = "Not expecting this? You can ignore this email.";
  const p = "margin:0 0 20px;font-size:16px;line-height:1.5";
  return {
    subject: `${who} invited you to ${what} on Markbase`,
    text: `${who} invited you to the vault ${what} on Markbase.\n\nOpen the vault: ${url}\n\n${how}\n\n${ignore}\n`,
    html: `<!doctype html>
<html lang="en"><body style="margin:0;padding:40px 24px;background:#ffffff;color:#18181b;font-family:-apple-system,'Segoe UI',Helvetica,Arial,sans-serif">
<div style="max-width:480px;margin:0 auto">
<p style="${p};font-weight:700">Markbase</p>
<p style="${p}"><strong>${escapeHtml(who)}</strong> invited you to the vault <strong>${escapeHtml(what)}</strong>.</p>
<p style="${p}"><a href="${escapeHtml(url)}" style="display:inline-block;padding:12px 20px;border-radius:8px;background:#e5ff6e;color:#18181b;font-weight:600;text-decoration:none">Open the vault</a></p>
<p style="${p}">${escapeHtml(how)}</p>
<p style="margin:0;font-size:13px;color:#71717a">${ignore}</p>
</div></body></html>`,
  };
}

/**
 * Mail an invite to the person it is for. True when it is on its way. False
 * when this instance sends no email, when the day's invites are used up, or
 * when it failed (logged): the invite stands, and its link can be sent by hand.
 */
export async function mailInvite(invite: VaultInvite, vaultName: string, invitedBy: string, url: string): Promise<boolean> {
  if (!mailIsOn()) return false;
  try {
    const { data: allowed } = await supabase
      .schema("docs")
      .rpc("claim_invite_email", { inviter: invitedBy, address: invite.email, per_sender: PER_SENDER, per_address: PER_ADDRESS })
      .throwOnError();
    if (!allowed) return false;
    await sendMail({ to: invite.email, ...inviteMail(await ownerDisplayName(invitedBy), vaultName, invite.email, url) });
    return true;
  } catch (e) {
    logFailure("mailInvite", e, "upstream");
    return false;
  }
}
