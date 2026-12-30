import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { FREE_LIMITS } from "@markbase/shared/limits";
import { DEFAULT_APP_URL } from "@markbase/shared/instance";
import { SignupCard } from "@/components/signup-card";
import { SiteHeader } from "@/components/site-header";
import { BLOG_POSTS } from "@/lib/blog";

// Every blog post ends with a way in, and "Get started" anywhere on the site
// means signing up. What a person finds there depends on who they are: a form,
// the app when they are signed in, or on a team's instance the need for an invite.

const at = vi.hoisted(() => ({ url: "", user: null as { id: string } | null, valid: false, empty: false }));

vi.mock("next/navigation", () => ({
  notFound: vi.fn(),
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));
vi.mock("@/lib/desktop", () => ({ inDesktopApp: async () => false }));
vi.mock("@/lib/instance-url", () => ({ instanceUrl: async () => at.url }));
vi.mock("@/lib/invite", () => ({
  instanceKnownEmpty: async () => at.empty,
  verifyInviteCodeForPage: async () => at.valid,
}));
vi.mock("@/lib/supabase/auth-providers", () => ({ authProviders: async () => ({ google: true }) }));
vi.mock("@/lib/supabase/server", () => ({ getCurrentUser: async () => at.user }));
vi.mock("@/components/auth-form", () => ({ AuthForm: () => <form id="auth" /> }));
vi.mock("@/app/join/join-form", () => ({ JoinForm: () => <form id="join" /> }));
vi.mock("@/components/stay-in-touch", () => ({ StayInTouchForm: () => null }));

const { default: BlogPostPage } = await import("@/app/blog/[slug]/page");
const { default: SignupPage } = await import("@/app/signup/page");

const post = async (slug: string) =>
  renderToStaticMarkup(await BlogPostPage({ params: Promise.resolve({ slug }) }));
const signup = async (query: { next?: string; code?: string } = {}) =>
  renderToStaticMarkup(await SignupPage({ searchParams: Promise.resolve(query) }));

beforeEach(() => {
  Object.assign(at, { url: DEFAULT_APP_URL, user: null, valid: false, empty: false });
});

describe("the sign-up card", () => {
  it("leads to sign-up and says what is free", () => {
    const html = renderToStaticMarkup(<SignupCard />);
    expect(html).toContain("Write with your agents in one document");
    expect(html).toContain(`Your first ${FREE_LIMITS.documents} documents are free.`);
    expect(html).toMatch(/href="\/signup"[^>]*>Get started/);
  });

  it.each(BLOG_POSTS.map((p) => [p.slug, p.signup] as const))("ends the post %s, before More posts", async (slug, own) => {
    const html = await post(slug);
    const card = html.indexOf(own ?? "Write with your agents in one document");
    expect(card).toBeGreaterThan(-1);
    expect(card).toBeLessThan(html.indexOf("More posts"));
  });
});

describe("the site header", () => {
  it("sends Get started to sign-up and Sign in to log-in", () => {
    const html = renderToStaticMarkup(<SiteHeader />);
    expect(html).toMatch(/href="\/signup"[^>]*>Get started/);
    expect(html).toMatch(/href="\/login"[^>]*>Sign in/);
  });
});

describe("the sign-up page", () => {
  it("shows a signed-out visitor the form", async () => {
    expect(await signup()).toContain('id="auth"');
  });

  it("sends someone signed in on to where they were going", async () => {
    at.user = { id: "u1" };
    await expect(signup({ next: "/dashboard/documents" })).rejects.toThrow("redirect:/dashboard/documents");
  });

  it("tells a visitor to a team's instance that joining takes an invite", async () => {
    at.url = "https://docs.example.com";
    const html = await signup();
    expect(html).toContain("Joining takes an invite link.");
    expect(html).toContain('href="/login?next=');
  });

  it("says so when the invite they came with is no longer valid", async () => {
    at.url = "https://docs.example.com";
    expect(await signup({ code: "old" })).toContain("This invite link is not valid any more.");
  });
});
