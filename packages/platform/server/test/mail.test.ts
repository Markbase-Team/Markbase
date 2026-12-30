import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mailIsOn, sendMail } from "../src/mail";

// The instance's own email: off until both settings are there, and what
// SendGrid is asked to send.

const fetched = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const MAIL = { to: "tim@example.com", subject: "Hello", text: "plain", html: "<p>rich</p>" };

beforeEach(() => {
  fetched.mockReset().mockResolvedValue(new Response(null, { status: 202 }));
  vi.stubGlobal("fetch", fetched);
  vi.stubEnv("SENDGRID_API_KEY", "test-key");
  vi.stubEnv("MAIL_FROM", "hello@example.com");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("mailIsOn", () => {
  it.each(["SENDGRID_API_KEY", "MAIL_FROM"])("needs %s", (name) => {
    expect(mailIsOn()).toBe(true);
    vi.stubEnv(name, "");
    expect(mailIsOn()).toBe(false);
  });
});

describe("sendMail", () => {
  it("sends both versions from our address, with no link rewritten", async () => {
    await sendMail(MAIL);
    const [url, init] = fetched.mock.calls[0];
    expect(url).toBe("https://api.sendgrid.com/v3/mail/send");
    expect(init.headers).toMatchObject({ Authorization: "Bearer test-key" });
    expect(JSON.parse(init.body as string)).toEqual({
      personalizations: [{ to: [{ email: MAIL.to }] }],
      from: { email: "hello@example.com", name: "Markbase" },
      subject: MAIL.subject,
      content: [{ type: "text/plain", value: MAIL.text }, { type: "text/html", value: MAIL.html }],
      tracking_settings: { click_tracking: { enable: false, enable_text: false }, open_tracking: { enable: false } },
    });
  });

  it("says why when SendGrid does not take it", async () => {
    fetched.mockResolvedValue(new Response("not a verified sender", { status: 403 }));
    await expect(sendMail(MAIL)).rejects.toThrow("SendGrid answered 403: not a verified sender");
  });
});
