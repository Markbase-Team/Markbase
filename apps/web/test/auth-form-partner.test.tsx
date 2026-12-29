// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ImgHTMLAttributes } from "react";

// Sign-in and sign-up repeat a partner's perk above the form, to a browser a
// partner's link brought (utm_source=hirey).

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("next/image", () => ({ default: (p: ImgHTMLAttributes<HTMLImageElement>) => <img alt={p.alt} /> }));
vi.mock("@/lib/supabase/client", () => ({ createSupabaseBrowserClient: () => ({}) }));
vi.mock("@/lib/funnels", () => ({ appFunnel: { track: vi.fn() } }));

const { AuthForm } = await import("../src/components/auth-form");

afterEach(() => cleanup());

describe("the auth form", () => {
  it("shows the perk to a browser a partner's link brought", () => {
    window.history.replaceState(null, "", "/signup?utm_source=hirey");
    render(<AuthForm mode="signup" />);
    expect(screen.getByRole("note").textContent).toBe("For Hirey members: Get up to 5,000 free requests, and an extra $25 for dreams.");
  });

  it("shows nothing extra to anyone else", () => {
    window.history.replaceState(null, "", "/signup");
    render(<AuthForm mode="signup" />);
    expect(screen.queryByRole("note")).toBeNull();
  });
});
