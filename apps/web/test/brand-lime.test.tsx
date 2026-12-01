// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The brand's lime is the theme's --primary. Every page and component that
// shows it carries the token's classes (bg-primary, text-primary-foreground on
// it, decoration-primary, the accent Button), never the hex: the boundary test
// keeps the hex out, and this proves each place still draws the lime.

// next/* and the server helpers the pages read, so each renders on its own.
vi.mock("next/font/google", () => {
  const font = () => ({ className: "", variable: "" });
  return { Manrope: font, Geist: font, Fragment_Mono: font };
});
vi.mock("next/image", () => ({
  default: ({ src, alt, className }: { src: string; alt: string; className?: string }) => <img src={src} alt={alt} className={className} />,
}));
vi.mock("next/link", () => ({
  default: ({ href, className, children, ...rest }: { href: string; className?: string; children: ReactNode; "aria-current"?: "page" }) => (
    <a href={href} className={className} aria-current={rest["aria-current"]}>
      {children}
    </a>
  ),
}));
let pathname = "/docs/agents";
const notFound = vi.fn(() => {
  throw new Error("NEXT_NOT_FOUND");
});
vi.mock("next/navigation", () => ({
  notFound: () => notFound(),
  redirect: vi.fn(),
  usePathname: () => pathname,
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("@/lib/latest-release", () => ({ latestMacVersion: async () => "2.2.2" }));
let url = "http://localhost:3005";
let empty = false;
vi.mock("@/lib/instance-url", () => ({ instanceUrl: async () => url }));
vi.mock("@/lib/desktop", () => ({ inDesktopApp: async () => false }));
vi.mock("@/lib/invite", () => ({ instanceKnownEmpty: async () => empty, verifyInviteCodeForPage: async () => true }));
vi.mock("@/components/instance-switcher", () => ({ InstanceSwitcher: () => null }));
vi.mock("@/lib/supabase/client", () => ({ createSupabaseBrowserClient: () => ({ auth: { signInWithPassword: vi.fn() } }) }));
vi.mock("@/components/signup-source-capture", () => ({ reportSignupSource: vi.fn() }));
vi.mock("@markbase/shared/api-client", () => ({ api: { json: vi.fn(), request: vi.fn() } }));
vi.mock("@/lib/supabase/server", () => ({ getCurrentUser: async () => null }));
vi.mock("@/lib/supabase/auth-providers", () => ({ authProviders: async () => ({ google: false }) }));
vi.mock("@/components/auth-form", () => ({
  AuthForm: ({ title, subtitle }: { title: string; subtitle: ReactNode }) => (
    <div>
      <h1>{title}</h1>
      <p>{subtitle}</p>
    </div>
  ),
}));
vi.mock("@markbase/docs/ui/guest-doc", () => ({ GuestDoc: () => null }));
vi.mock("@markbase/docs/server", () => ({
  getLinkByToken: async () => ({ doc_id: "d1", mode: "member", capability: "editor" }),
  getDocument: async () => ({ id: "d1", title: "Runbook", owner_id: "u1", content: "" }),
  getUserDisplay: async () => ({ name: "Sam", email: null }),
  grantMember: vi.fn(),
}));

const { MarkbaseLanding } = await import("../src/app/markbase-landing");
const { default: BlogPostPage } = await import("../src/app/blog/[slug]/page");
const { default: JoinPage } = await import("../src/app/join/page");
const { JoinForm } = await import("../src/app/join/join-form");
const { default: ShareLinkPage } = await import("../src/app/d/[token]/page");
const { OpenInApp } = await import("../src/app/open/open-in-app");
const { BlogList } = await import("../src/components/blog-list");
const { DocsBody } = await import("../src/components/docs/docs-body");
const { DocsQuestions } = await import("../src/components/docs/docs-questions");
const { DocsSidebar } = await import("../src/components/docs/docs-sidebar");
const { SITE_PRIMARY_BTN, SiteHeader } = await import("../src/components/site-header");
const { StayInTouchForm } = await import("../src/components/stay-in-touch");
const { BLOG_POSTS, blogPost, blogSections } = await import("../src/lib/blog");

/** The page carries no hex lime anywhere it renders. */
function noHex(container: HTMLElement) {
  expect(container.innerHTML).not.toMatch(/e5ff6e/i);
}
const classOf = (el: Element | null) => el?.getAttribute("class") ?? "";

beforeEach(() => {
  url = "http://localhost:3005";
  empty = false;
  pathname = "/docs/agents";
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("the landing page", () => {
  it("draws its lime highlights, command text, steps and agent tags from the token", async () => {
    const { container } = render(await MarkbaseLanding());
    noHex(container);
    expect(classOf(screen.getAllByText("agents").find((n) => n.tagName === "MARK") ?? null)).toContain("bg-primary");
    // The commands in the dark cards are lime text.
    expect(container.querySelectorAll("pre.text-primary").length).toBeGreaterThanOrEqual(2);
    // The agent tags on the illustration and the comment card.
    expect([...container.querySelectorAll("span")].filter((s) => s.textContent === "agent" && classOf(s).includes("bg-primary"))).toHaveLength(2);
    // A step's number: lime on the dark step, ink on the others.
    expect(container.querySelectorAll(".bg-primary.text-primary-foreground").length).toBeGreaterThanOrEqual(1);
    expect(container.querySelectorAll(".bg-zinc-900.text-white").length).toBeGreaterThanOrEqual(1);
  });
});

describe("a blog post", () => {
  it("shows its kind as a lime badge, with lime list markers and link underlines from the token", async () => {
    // A post with a steps block: its numbers sit in lime circles, its links underlined in lime.
    const post = BLOG_POSTS.find((p) => blogSections(blogPost(p.slug)!.markdown).sections.some((sec) => sec.steps))!;
    const { container } = render(await BlogPostPage({ params: Promise.resolve({ slug: post.slug }) }));
    noHex(container);
    const badge = screen.getAllByText(post.kind).find((n) => classOf(n).includes("rounded-full"));
    expect(classOf(badge ?? null)).toContain("bg-primary");
    expect(classOf(badge ?? null)).toContain("text-primary-foreground");
    expect(container.innerHTML).toContain("decoration-primary");
    expect(container.innerHTML).toContain("before:bg-primary");
  });
});

describe("the join page", () => {
  it("opens the desktop app with the accent button on an invited team instance", async () => {
    const { container } = render(await JoinPage({ searchParams: Promise.resolve({ code: "abc" }) }));
    noHex(container);
    const open = screen.getByText("Open in desktop app").closest("a");
    expect(classOf(open)).toContain("bg-primary");
    expect(classOf(open)).toContain("h-12");
  });

  it("makes creating the admin account the accent action on an empty instance, and the app link secondary", async () => {
    empty = true;
    const { container } = render(await JoinPage({ searchParams: Promise.resolve({}) }));
    noHex(container);
    expect(classOf(screen.getByText("Create the admin account").closest("a"))).toContain("bg-primary");
    expect(classOf(screen.getByText("Open in desktop app").closest("a"))).not.toContain("bg-primary");
  });

  it("submits the join form with the accent button", () => {
    const { container } = render(<JoinForm code="abc" next="/dashboard" />);
    noHex(container);
    const submit = screen.getByRole("button", { name: "Create your account" });
    expect(classOf(submit)).toContain("bg-primary");
    expect(classOf(submit)).toContain("w-full");
  });
});

describe("a member share link, signed out", () => {
  it("names the document on the lime, with the text colour that pairs with it", async () => {
    const { container } = render(await ShareLinkPage({ params: Promise.resolve({ token: "t1" }) }));
    noHex(container);
    const title = screen.getByText("Runbook");
    expect(classOf(title)).toContain("bg-primary");
    expect(classOf(title)).toContain("text-primary-foreground");
  });
});

describe("open in the app", () => {
  it("makes opening the desktop app the accent action", () => {
    vi.useFakeTimers();
    const { container } = render(<OpenInApp appLink="#app" webPath="#web" />);
    noHex(container);
    expect(classOf(screen.getByText("Open in the desktop app").closest("a"))).toContain("bg-primary");
  });
});

describe("the blog list", () => {
  it("puts the newest post on the lime and the rest on grey", () => {
    const [newest, older] = BLOG_POSTS;
    const { container } = render(<BlogList posts={[newest, older]} />);
    noHex(container);
    expect(classOf(screen.getByText(newest.title).closest("a"))).toContain("bg-primary");
    expect(classOf(screen.getByText(older.title).closest("a"))).toContain("bg-zinc-100");
  });
});

describe("the docs site", () => {
  it("marks the section and the page you are on with the lime", () => {
    const body = render(
      <DocsBody markdown="# Agents" section="Get started">
        <p>Body</p>
      </DocsBody>,
    );
    expect(classOf(screen.getByText("Get started"))).toContain("bg-primary");
    noHex(body.container);
    const questions = render(<DocsQuestions />);
    expect(questions.container.querySelector(".bg-primary")).not.toBeNull();
    noHex(questions.container);
    const sidebar = render(
      <DocsSidebar
        nav={[
          {
            title: "Get started",
            pages: [
              { slug: "agents", title: "Agents" },
              { slug: "vaults", title: "Vaults" },
            ],
          },
        ]}
      />,
    );
    noHex(sidebar.container);
    const here = sidebar.container.querySelector('a[aria-current="page"]');
    expect(classOf(here)).toContain("bg-primary");
    expect(classOf(here)).toContain("text-primary-foreground");
  });
});

describe("the site header and the stay-in-touch form", () => {
  it("give their one action the accent button", () => {
    expect(SITE_PRIMARY_BTN).toContain("bg-primary");
    const header = render(<SiteHeader />);
    noHex(header.container);
    expect(classOf(screen.getByText("Get started").closest("a"))).toContain("bg-primary");
    const form = render(<StayInTouchForm />);
    noHex(form.container);
    expect(classOf(screen.getByRole("button", { name: /Notify me/ }))).toContain("bg-primary");
  });

  it("keeps the accent button while the address is sent", async () => {
    let answer: (r: Response) => void = () => {};
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((r) => (answer = r))));
    const { container } = render(<StayInTouchForm />);
    const input = screen.getByLabelText("Email address");
    fireEvent.change(input, { target: { value: "sam@example.com" } });
    await act(async () => {
      fireEvent.submit(input.closest("form")!);
    });
    const button = container.querySelector('button[type="submit"]');
    expect(classOf(button)).toContain("bg-primary");
    expect((button as HTMLButtonElement).disabled).toBe(true);
    await act(async () => answer(new Response(JSON.stringify({}), { status: 200 })));
    vi.unstubAllGlobals();
  });
});
