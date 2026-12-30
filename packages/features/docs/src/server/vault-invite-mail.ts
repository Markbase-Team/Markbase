import { brandMail } from "@markbase/server/brand-mail";
import { mailIsOn, sendMail } from "@markbase/server/mail";
import { supabase } from "@markbase/server/supabase";
import { escapeHtml } from "@markbase/shared/escape-html";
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
  const how = `Sign in as ${email} to open it.`;
  const note = "The link works for 14 days. Not expecting this? You can ignore this email.";
  return {
    subject: `${who} invited you to ${what} on Markbase`,
    text: `${who} invited you to the vault ${what} on Markbase. ${how}\n\nOpen the vault: ${url}\n\n${note}\n`,
    html: brandMail({
      preview: `${who} invited you to the vault ${what}. ${how}`,
      title: `You're invited to ${what}`,
      bodyHtml: `<b>${escapeHtml(who)}</b> invited you to the vault <b>${escapeHtml(what)}</b> on Markbase. ${escapeHtml(how)}`,
      button: { label: "Open the vault", url },
      note,
      reason: `You're getting this because ${who} invited this address to the vault ${what}.`,
    }),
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
