// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ImgHTMLAttributes } from "react";

// Forgetting a password: ask for the email, open its link, choose a new one.

type Failure = { message: string } | null;
const resetPasswordForEmail = vi.fn<(email: string, options: { redirectTo: string }) => Promise<{ error: Failure }>>();
const updateUser = vi.fn<(p: { password: string }) => Promise<{ error: Failure }>>();
const getCurrentUser = vi.fn<() => Promise<{ id: string; email?: string } | null>>();
const push = vi.fn<(path: string) => void>();
const redirect = vi.fn((path: string): never => {
  throw new Error(`redirect ${path}`);
});

vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh: vi.fn() }), redirect: (p: string) => redirect(p) }));
vi.mock("next/image", () => ({ default: (p: ImgHTMLAttributes<HTMLImageElement>) => <img alt={p.alt} /> }));
vi.mock("@/lib/supabase/client", () => ({ createSupabaseBrowserClient: () => ({ auth: { resetPasswordForEmail, updateUser } }) }));
vi.mock("@/lib/supabase/server", () => ({ getCurrentUser }));

const { default: ForgotPasswordPage } = await import("../src/app/forgot-password/page");
const { default: ResetPasswordPage } = await import("../src/app/reset-password/page");
const { AuthForm } = await import("../src/components/auth-form");

const REDIRECT = `${window.location.origin}/auth/callback?next=%2Freset-password`;

beforeEach(() => {
  push.mockReset();
  resetPasswordForEmail.mockReset().mockResolvedValue({ error: null });
  updateUser.mockReset().mockResolvedValue({ error: null });
  getCurrentUser.mockReset().mockResolvedValue({ id: "u1", email: "ada@example.com" });
});
afterEach(() => cleanup());

describe("the log-in form", () => {
  it("offers a way to reset the password, and the sign-up form does not", () => {
    render(<AuthForm mode="login" />);
    expect(screen.getByRole("link", { name: "Forgot password?" }).getAttribute("href")).toBe("/forgot-password");
    cleanup();
    render(<AuthForm mode="signup" />);
    expect(screen.queryByRole("link", { name: "Forgot password?" })).toBeNull();
  });
});

describe("/forgot-password", () => {
  const ask = () => {
    render(<ForgotPasswordPage />);
    fireEvent.change(screen.getByPlaceholderText("you@example.com"), { target: { value: "ada@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Email me a link" }));
  };

  it("sends the email, then says to check it, and can send it again", async () => {
    ask();
    await screen.findByRole("heading", { name: "Check your email" });
    expect(resetPasswordForEmail).toHaveBeenCalledWith("ada@example.com", { redirectTo: REDIRECT });
    fireEvent.click(screen.getByRole("button", { name: "Resend email" }));
    expect(await screen.findByText("Email sent.")).toBeTruthy();
    expect(resetPasswordForEmail).toHaveBeenCalledTimes(2);
  });

  it("goes back to the form with the address still there", async () => {
    ask();
    fireEvent.click(await screen.findByRole("button", { name: "Go back" }));
    expect(screen.getByDisplayValue("ada@example.com")).toBeTruthy();
  });

  it("says why the email could not be sent", async () => {
    resetPasswordForEmail.mockResolvedValue({ error: { message: "Email rate limit exceeded" } });
    ask();
    expect(await screen.findByText("Email rate limit exceeded")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Check your email" })).toBeNull();
  });
});

describe("/reset-password", () => {
  const choose = async () => {
    render(await ResetPasswordPage());
    fireEvent.change(screen.getByPlaceholderText("New password"), { target: { value: "a new password" } });
    fireEvent.click(screen.getByRole("button", { name: "Save password" }));
  };

  it("names the account, saves the password and opens the documents", async () => {
    await choose();
    expect(screen.getByDisplayValue("ada@example.com")).toBeTruthy();
    await waitFor(() => expect(push).toHaveBeenCalledWith("/dashboard/documents"));
    expect(updateUser).toHaveBeenCalledWith({ password: "a new password" });
  });

  it("stays, with the reason, when the password is refused", async () => {
    updateUser.mockResolvedValue({ error: { message: "New password should be different from the old password." } });
    await choose();
    expect(await screen.findByText("New password should be different from the old password.")).toBeTruthy();
    expect(push).not.toHaveBeenCalled();
  });

  it("shows an account with no address too", async () => {
    getCurrentUser.mockResolvedValue({ id: "u1" });
    render(await ResetPasswordPage());
    expect((screen.getByLabelText("Email") as HTMLInputElement).value).toBe("");
  });

  it("starts over for someone who is not signed in", async () => {
    getCurrentUser.mockResolvedValue(null);
    await expect(ResetPasswordPage()).rejects.toThrow("redirect /forgot-password");
  });
});
