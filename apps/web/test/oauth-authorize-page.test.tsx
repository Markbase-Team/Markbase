// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// The page that approves a connector (Claude, ChatGPT…): its Connect button
// reports the agent to Google Analytics as the approval is sent.

vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ getCurrentUser: async () => ({ id: "u1", email: "person@example.com" }) }));
vi.mock("@/lib/mcp-oauth", () => ({ oauthSecret: () => "secret" }));
vi.mock("@markbase/server/mcp-oauth", () => ({
  OAUTH_AUTHORIZE_PATH: "/oauth/authorize",
  checkAuthorize: () => ({
    ok: true,
    client: { name: "Claude" },
    clientId: "c1",
    redirectUri: "https://claude.ai/api/mcp/auth_callback",
    challenge: "abc",
  }),
}));
const { default: OAuthAuthorizePage } = await import("../src/app/oauth/authorize/page");

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("OAuthAuthorizePage", () => {
  it("reports connect_agent when Connect is pressed", async () => {
    const gtag = vi.fn();
    vi.stubGlobal("gtag", gtag);
    render(await OAuthAuthorizePage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByRole("heading").textContent).toBe("Connect Claude to Markbase");
    expect(screen.getByText("Then, back in Claude, send this. Connect copies it for you.")).toBeTruthy();
    expect(screen.getByText(/Write a PRD/)).toBeTruthy();
    const form = screen.getByRole("button", { name: "Connect" }).closest("form")!;
    form.addEventListener("submit", (e) => e.preventDefault());
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    expect(gtag).toHaveBeenCalledWith("event", "connect_agent", { via: "connector", agent: "Claude" });
  });
});
