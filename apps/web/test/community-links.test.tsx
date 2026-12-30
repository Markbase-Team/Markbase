// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MAC_DOWNLOAD_URL } from "@markbase/shared/downloads";
import { DEFAULT_APP_URL } from "@markbase/shared/instance";

// The community links: after a download, and under the hosted sign-in and
// sign-up, and in the footer. And the way there: the landing's buttons lead to /download.

const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) Mobile/15E148 Safari/604.1";
const at = vi.hoisted(() => ({ ua: "", url: "" }));

vi.mock("next/headers", () => ({ headers: async () => new Headers({ "user-agent": at.ua }) }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("next/font/local", () => ({ default: () => ({ className: "font", variable: "font" }) }));
vi.mock("@/lib/supabase/server", () => ({ getCurrentUser: async () => null }));
vi.mock("@markbase/docs/server", () => ({ listPublishedDocs: async () => [], dreamsOnFor: async () => false }));
vi.mock("@/lib/latest-release", () => ({ latestMacVersion: async () => null }));
vi.mock("@/lib/instance-url", () => ({ instanceUrl: async () => at.url }));
vi.mock("@/lib/invite", () => ({ instanceKnownEmpty: async () => false, verifyInviteCodeForPage: async () => true }));
vi.mock("@/lib/supabase/auth-providers", () => ({ authProviders: async () => ({ google: true }) }));
vi.mock("@/components/stay-in-touch", () => ({ StayInTouchForm: () => null }));
vi.mock("@/components/auth-form", () => ({ AuthForm: () => <form /> }));
vi.mock("@/components/instance-switcher", () => ({ InstanceSwitcher: () => null }));
vi.mock("@/app/join/join-form", () => ({ JoinForm: () => <form /> }));

const { COMMUNITY_LINKS } = await import("@markbase/shared/community");
const { default: DownloadPage } = await import("@/app/download/page");
const { StartDownload } = await import("@/app/download/start-download");
const { default: LoginPage } = await import("@/app/login/page");
const { default: SignupPage } = await import("@/app/signup/page");
const { MarkbaseLanding } = await import("@/app/markbase-landing");

const { SiteFooter } = await import("@/components/site-footer");

const X = "https://x.com/MarkbaseSo";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the download page", () => {
  it("thanks a person on a computer, with every community link and a way to try again", async () => {
    at.ua = MAC;
    const html = renderToStaticMarkup(await DownloadPage());
    expect(html).toContain("Thanks for downloading Markbase!");
    expect(html).toContain(`href="${MAC_DOWNLOAD_URL}"`);
    for (const { href } of COMMUNITY_LINKS) expect(html).toContain(`href="${href}"`);
  });

  it("offers a phone the web app and no download", async () => {
    at.ua = IPHONE;
    const html = renderToStaticMarkup(await DownloadPage());
    expect(html).not.toContain(MAC_DOWNLOAD_URL);
    expect(html).not.toContain("Thanks for downloading");
    expect(html).toContain(X);
  });

  it("starts the download once, and not after the person has left", () => {
    vi.useFakeTimers();
    const assign = vi.fn();
    vi.stubGlobal("location", { assign });
    render(<StartDownload />).unmount();
    vi.runAllTimers();
    expect(assign).not.toHaveBeenCalled();
    render(<StartDownload />);
    vi.runAllTimers();
    expect(assign.mock.calls).toEqual([[MAC_DOWNLOAD_URL]]);
  });
});

describe("sign-in and sign-up", () => {
  const pages = async () => [
    renderToStaticMarkup(await LoginPage({ searchParams: Promise.resolve({}) })),
    renderToStaticMarkup(await SignupPage({ searchParams: Promise.resolve({}) })),
  ];

  it("show the links on markbase.so", async () => {
    Object.assign(at, { ua: MAC, url: DEFAULT_APP_URL });
    for (const html of await pages()) expect(html).toContain(X);
  });

  it("do not inside the desktop app, or on a team's own instance", async () => {
    Object.assign(at, { ua: `${MAC} MarkbaseDesktop/2.2.5`, url: DEFAULT_APP_URL });
    for (const html of await pages()) expect(html).not.toContain(X);
    Object.assign(at, { ua: MAC, url: "https://docs.acme.internal" });
    for (const html of await pages()) expect(html).not.toContain(X);
  });
});

describe("the site's footer", () => {
  it("links every community place, each icon with its name", () => {
    const { getByRole } = render(<SiteFooter />);
    for (const { name, href } of COMMUNITY_LINKS) expect(getByRole("link", { name }).getAttribute("href")).toBe(href);
  });
});

describe("the landing's nav", () => {
  it("offers Get started at a phone's width and the download from there up", async () => {
    render(await MarkbaseLanding());
    const nav = document.querySelector('nav[aria-label="Primary"]')!;
    expect(nav.querySelector('a[href="/signup"]')!.className).toContain("md:hidden");
    expect(nav.querySelector('a[href="/download"]')!.className).toMatch(/hidden.*md:inline-flex/);
  });
});
