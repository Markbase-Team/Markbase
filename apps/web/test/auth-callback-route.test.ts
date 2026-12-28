import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The sign-up confirmation email's link carries a token hash, so it signs the
// person in from any browser. The desktop app's magic link and Google's code
// keep their own way in.

type AuthResult = { data: { user: null }; error: { message: string } | null };
const verifyOtp = vi.fn<(params: { type: string; token_hash: string }) => Promise<AuthResult>>();
const exchangeCodeForSession = vi.fn<(code: string) => Promise<AuthResult>>();
vi.mock("@supabase/ssr", () => ({ createServerClient: () => ({ auth: { verifyOtp, exchangeCodeForSession } }) }));

const { GET } = await import("../src/app/auth/callback/route");

const visit = async (query: string) => (await GET(new NextRequest(`https://markbase.so/auth/callback?${query}`))).headers.get("location");

beforeEach(() => {
  verifyOtp.mockReset().mockResolvedValue({ data: { user: null }, error: null });
  exchangeCodeForSession.mockReset().mockResolvedValue({ data: { user: null }, error: null });
});

describe("GET /auth/callback", () => {
  it("confirms an email sign-up from its link and goes on to the page asked for", async () => {
    expect(await visit("next=%2Fdashboard&token_hash=h1&type=email")).toBe("https://markbase.so/dashboard");
    expect(verifyOtp).toHaveBeenCalledWith({ type: "email", token_hash: "h1" });
    expect(exchangeCodeForSession).not.toHaveBeenCalled();
  });

  it("opens the new password page from a reset link", async () => {
    expect(await visit("next=%2Freset-password&token_hash=h3&type=recovery")).toBe("https://markbase.so/reset-password");
    expect(verifyOtp).toHaveBeenCalledWith({ type: "recovery", token_hash: "h3" });
  });

  it.each(["", "&type=invite"])("reads any other token hash as the desktop app's magic link (%s)", async (type) => {
    await visit(`next=%2Fdashboard&token_hash=h2${type}`);
    expect(verifyOtp).toHaveBeenCalledWith({ type: "magiclink", token_hash: "h2" });
  });

  it("exchanges Google's code", async () => {
    expect(await visit("next=%2Fdashboard&code=c1")).toBe("https://markbase.so/dashboard");
    expect(exchangeCodeForSession).toHaveBeenCalledWith("c1");
  });

  it("sends an expired link to the login page with the reason", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    verifyOtp.mockResolvedValue({ data: { user: null }, error: { message: "Email link is invalid or has expired" } });
    expect(await visit("next=%2Fdashboard&token_hash=old&type=email")).toBe(
      "https://markbase.so/login?error=Email%20link%20is%20invalid%20or%20has%20expired",
    );
  });
});
