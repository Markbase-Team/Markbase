// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ImgHTMLAttributes } from "react";

// Signing up with an email and password ends on a page that asks for the
// address to be confirmed, and so does logging in before it is.

type Failure = { message: string; code?: string } | null;
type Credentials = { email: string; password: string };
type WithRedirect = { email: string; options: { emailRedirectTo: string; data?: { mb_source?: string } } };
const signUp = vi.fn<(p: Credentials & WithRedirect) => Promise<{ data: { session: object | null }; error: Failure }>>();
const signInWithPassword = vi.fn<(p: Credentials) => Promise<{ error: Failure }>>();
const resend = vi.fn<(p: WithRedirect & { type: string }) => Promise<{ error: Failure }>>();
const push = vi.fn<(path: string) => void>();

vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }));
vi.mock("next/image", () => ({ default: (p: ImgHTMLAttributes<HTMLImageElement>) => <img alt={p.alt} /> }));
vi.mock("@/lib/supabase/client", () => ({ createSupabaseBrowserClient: () => ({ auth: { signUp, signInWithPassword, resend } }) }));
vi.mock("@/lib/funnels", () => ({ appFunnel: { track: vi.fn() } }));
vi.mock("@/components/signup-source-capture", () => ({ reportSignupSource: vi.fn() }));

const { AuthForm } = await import("../src/components/auth-form");

const NEXT = "/oauth/authorize?client_id=c1";
const REDIRECT = `${window.location.origin}/auth/callback?next=${encodeURIComponent(NEXT)}`;

function submit(mode: "signup" | "login") {
  render(<AuthForm mode={mode} next={NEXT} />);
  fireEvent.change(screen.getByPlaceholderText("you@example.com"), { target: { value: "ada@example.com" } });
  fireEvent.change(screen.getByPlaceholderText("Your password"), { target: { value: "correct horse" } });
  fireEvent.submit(screen.getByPlaceholderText("Your password").closest("form")!);
}
const confirmPage = () => screen.findByRole("heading", { name: "Check your email" });

beforeEach(() => {
  push.mockReset();
  signUp.mockReset().mockResolvedValue({ data: { session: null }, error: null });
  signInWithPassword.mockReset().mockResolvedValue({ error: null });
  resend.mockReset().mockResolvedValue({ error: null });
});
afterEach(() => cleanup());

describe("confirming an email address", () => {
  it("replaces the sign-up form with the confirm page, naming the address", async () => {
    submit("signup");
    await confirmPage();
    expect(screen.getByText("ada@example.com")).toBeTruthy();
    expect(screen.queryByPlaceholderText("Your password")).toBeNull();
    expect(signUp.mock.calls[0]![0].options.emailRedirectTo).toBe(REDIRECT);
    expect(push).not.toHaveBeenCalled();
  });

  it("keeps where the sign-up came from with the account, for a link opened in another browser", async () => {
    document.cookie = "mb_source=came-from-hirey";
    submit("signup");
    await confirmPage();
    expect(signUp.mock.calls[0]![0].options.data).toEqual({ mb_source: "came-from-hirey" });
    document.cookie = "mb_source=; Max-Age=0";
    cleanup();
    submit("signup");
    await confirmPage();
    expect(signUp.mock.calls[1]![0].options.data).toEqual({ mb_source: undefined });
  });

  it("goes straight in when the account needs no confirming", async () => {
    signUp.mockResolvedValue({ data: { session: {} }, error: null });
    submit("signup");
    await waitFor(() => expect(push).toHaveBeenCalledWith(NEXT));
  });

  it("keeps the form, with the reason, when the sign-up is refused", async () => {
    signUp.mockResolvedValue({ data: { session: null }, error: { message: "Password is too short" } });
    submit("signup");
    expect(await screen.findByText("Password is too short")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Check your email" })).toBeNull();
  });

  it("shows the confirm page to a log-in before the address is confirmed", async () => {
    signInWithPassword.mockResolvedValue({ error: { message: "Email not confirmed", code: "email_not_confirmed" } });
    submit("login");
    await confirmPage();
  });

  it("leaves a wrong password, and a good log-in, as they were", async () => {
    signInWithPassword.mockResolvedValueOnce({ error: { message: "Invalid login credentials", code: "invalid_credentials" } });
    submit("login");
    expect(await screen.findByText("Invalid login credentials")).toBeTruthy();
    fireEvent.submit(screen.getByPlaceholderText("Your password").closest("form")!);
    await waitFor(() => expect(push).toHaveBeenCalledWith(NEXT));
  });

  it("sends the email again, to the same page", async () => {
    submit("signup");
    await confirmPage();
    fireEvent.click(screen.getByRole("button", { name: "Resend email" }));
    expect(await screen.findByText("Email sent.")).toBeTruthy();
    expect(resend).toHaveBeenCalledWith({ type: "signup", email: "ada@example.com", options: { emailRedirectTo: REDIRECT } });
  });

  it("says why the email could not be sent again", async () => {
    resend.mockResolvedValue({ error: { message: "You can only request this after 50 seconds." } });
    submit("signup");
    await confirmPage();
    fireEvent.click(screen.getByRole("button", { name: "Resend email" }));
    expect(await screen.findByText("You can only request this after 50 seconds.")).toBeTruthy();
    expect(screen.queryByText("Email sent.")).toBeNull();
  });

  it("goes back to the form", async () => {
    submit("signup");
    await confirmPage();
    fireEvent.click(screen.getByRole("button", { name: "Go back" }));
    expect(screen.getByPlaceholderText("you@example.com")).toBeTruthy();
  });
});
