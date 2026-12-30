import { beforeEach, describe, expect, it, vi } from "vitest";
import { CALLER_HEADER, serializeCaller, type Caller } from "@markbase/shared/auth";
import type { Mail } from "@markbase/server/mail";

// An invite to a vault is mailed to the person it is for, and stands whether
// or not the mail went out.

const VAULT = "5b0f6c1e-3d1b-4a53-9a55-0c5c1f0e7a11";
let on = true;
let claim: { data: boolean | null; error?: Error } = { data: true };
const sendMail = vi.fn<(mail: Mail) => Promise<void>>();
const rpc = vi.fn((_name: string, _args: object) => ({
  throwOnError: async () => {
    if (claim.error) throw claim.error;
    return claim;
  },
}));
const inviteToVault = vi.fn(async (..._args: string[]) => INVITE);
const INVITE = { id: "i1", email: "tim@example.com", token: "tok", created_at: "2026-12-30", expires_at: "2027-01-13", capability: "editor" as const };
vi.mock("@markbase/server/mail", () => ({ mailIsOn: () => on, sendMail: (m: Mail) => sendMail(m) }));
vi.mock("@markbase/server/supabase", () => ({ supabase: { schema: () => ({ rpc }) } }));
let refused = false;
vi.mock("@markbase/server/signup-domains", () => ({ isRefusedEmail: async () => refused }));
vi.mock("../src/server/owner-name", () => ({ ownerDisplayName: async () => "Olga", forgetOwnerName: () => {} }));
vi.mock("../src/server/vaults", async (real) => ({
  ...(await real<typeof import("../src/server/vaults")>()),
  getVault: async () => ({ id: VAULT, name: "Work", owner_id: "olga", kind: "team" }),
}));
vi.mock("../src/server/vault-team", async (real) => ({
  ...(await real<typeof import("../src/server/vault-team")>()),
  describeVaultPeople: async () => [{ id: "olga", name: "Olga", email: "olga@example.com", role: "owner" }],
  inviteToVault: (...args: string[]) => inviteToVault(...args),
}));

const { inviteMail, mailInvite } = await import("../src/server/vault-invite-mail");
const { inviteToVaultEndpoint } = await import("../src/handlers/vault-team");

const URL_ = "https://markbase.so/v/tok";
const mail = () => mailInvite(INVITE, "Work", "olga", URL_);

beforeEach(() => {
  on = true;
  refused = false;
  claim = { data: true };
  inviteToVault.mockClear();
  rpc.mockClear();
  sendMail.mockReset().mockResolvedValue();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("mailInvite", () => {
  it("mails the link to the person invited, counted against the day", async () => {
    expect(await mail()).toBe(true);
    expect(rpc).toHaveBeenCalledWith("claim_invite_email", { inviter: "olga", address: INVITE.email, per_sender: 20, per_address: 3 });
    const sent = sendMail.mock.calls[0][0];
    expect(sent).toMatchObject({ to: INVITE.email, subject: "Olga invited you to Work on Markbase" });
    for (const body of [sent.text, sent.html]) {
      expect(body).toContain(URL_);
      expect(body).toContain("Sign in as tim@example.com");
    }
  });

  it("sends nothing on an instance without email", async () => {
    on = false;
    expect(await mail()).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("sends nothing once the day's invites are used up", async () => {
    claim = { data: false };
    expect(await mail()).toBe(false);
    expect(sendMail).not.toHaveBeenCalled();
  });

  it("sends nothing when they cannot be counted, and logs it", async () => {
    claim = { data: null, error: new Error("no database") };
    expect(await mail()).toBe(false);
    expect(sendMail).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalled();
  });

  it("says so when the mail is refused", async () => {
    sendMail.mockRejectedValue(new Error("SendGrid answered 403"));
    expect(await mail()).toBe(false);
  });
});

describe("inviteMail", () => {
  it("names the vault wherever it speaks of it", () => {
    const { subject, text, html } = inviteMail("Olga", "R&D plans", INVITE.email, URL_);
    expect(subject).toContain("R&D plans");
    expect(text).toContain("the vault R&D plans on Markbase");
    expect(html).toContain("You're invited to R&amp;D plans</h1>");
    expect(html).toContain("<b>Olga</b> invited you to the vault <b>R&amp;D plans</b> on Markbase.");
    expect(html).toContain("Olga invited you to the vault R&amp;D plans. Sign in");
    expect(html).toContain("Olga invited this address to the vault R&amp;D plans.");
  });

  it("keeps names people chose from being markup, extra lines or an essay", () => {
    const { subject, html } = inviteMail("<b>Eve</b>\r\nBcc: x@y.z", "W".repeat(200), INVITE.email, `${URL_}?a="b"`);
    expect(html).toContain("<b>&lt;b&gt;Eve&lt;/b&gt; Bcc: x@y.z</b> invited you");
    expect(html).not.toContain("<b>Eve");
    expect(html).toContain('href="https://markbase.so/v/tok?a=&quot;b&quot;"');
    expect(subject).not.toMatch(/[\r\n]/);
    expect(subject).toContain(`${"W".repeat(59)}…`);
  });
});

describe("inviting someone", () => {
  const caller = { via: "session", ownerId: "olga", email: "olga@example.com" } as Caller;
  const invite = async () => {
    const res = await inviteToVaultEndpoint.handle(
      new Request(`https://markbase.so/api/v1/vaults/${VAULT}/invites`, {
        method: "POST",
        headers: { [CALLER_HEADER]: serializeCaller(caller), host: "markbase.so" },
        body: JSON.stringify({ email: "Tim@Example.com" }),
      }),
      { id: VAULT }
    );
    return { status: res.status, body: await res.json() };
  };

  it("neither invites nor mails an address on the list of temporary ones", async () => {
    refused = true;
    expect(await invite()).toEqual({ status: 400, body: { error: "Temporary email addresses cannot be invited. Use their regular one." } });
    expect(inviteToVault).not.toHaveBeenCalled();
    expect(sendMail).not.toHaveBeenCalled();
  });

  it.each([true, false])("answers with the link, and whether it was mailed: %s", async (mailed) => {
    on = mailed;
    expect(await invite()).toMatchObject({ status: 201, body: { invite: { email: INVITE.email, url: URL_ }, emailed: mailed } });
  });
});
