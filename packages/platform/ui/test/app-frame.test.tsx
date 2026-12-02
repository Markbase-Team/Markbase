// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MeFlags } from "@markbase/shared/flags";

// The frame around a page: a rail only when there is more than one entry to
// move between, with the account row in its footer; otherwise no rail, and
// the account row and brand handed to the page's own sidebar. The flags
// request is faked.

let answer: Promise<MeFlags>;
vi.mock("../src/app-cache", () => ({ cachedGet: () => answer, peekGet: () => undefined }));

const { AppFrame } = await import("../src/app-rail");
const { useShellChrome } = await import("../src/shell-chrome");
const { NavigationProvider } = await import("../src/navigation");

beforeEach(() => {
  answer = Promise.resolve({ flags: [] });
  window.matchMedia ??= (query: string): MediaQueryList =>
    ({ matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false }) as MediaQueryList;
});
afterEach(() => cleanup());

function Link({ href, children, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; children: ReactNode }) {
  return (
    <a href={href} {...rest}>
      {children}
    </a>
  );
}

/** A feature sidebar: shows what the shell handed it. */
function Page() {
  const { account, brand } = useShellChrome();
  return (
    <section data-testid="page">
      {brand}
      {account ? <div data-testid="page-account">{account}</div> : <p>no account here</p>}
    </section>
  );
}

const DOCS = { id: "documents", title: "Documents", href: "/dashboard/documents", icon: "FileText" };
const SKILLS = { id: "skills", title: "Skills", href: "/dashboard/skills", icon: "Sparkles" };
const FLAGGED = { id: "connections", title: "Connections", href: "/dashboard/connections", icon: "Plug", flag: "connections" };

function frame(entries: (typeof DOCS & { flag?: string })[]) {
  return (
    <NavigationProvider value={{ pathname: "/", searchParams: new URLSearchParams(), push: () => {}, refresh: () => {}, routes: {} as never, Link }}>
      <AppFrame entries={entries} account={<button type="button">ada@example.com</button>} brand={<span>Markbase</span>} dialogs={<p>settings dialog</p>}>
        <Page />
      </AppFrame>
    </NavigationProvider>
  );
}

describe("AppFrame", () => {
  it("has no rail for one entry, and hands the account row and brand to the page", () => {
    render(frame([DOCS]));
    expect(screen.queryByRole("link", { name: "Documents" })).toBeNull();
    expect(screen.getByTestId("page-account").textContent).toBe("ada@example.com");
    expect(screen.getByText("Markbase")).toBeTruthy();
    expect(screen.getByText("settings dialog")).toBeTruthy();
    const root = screen.getByTestId("page").closest("[style]") as HTMLElement;
    expect(root.style.getPropertyValue("--rail-w")).toBe("0px");
    expect(root.style.getPropertyValue("--traffic-light-inset")).toBe("76px");
  });

  it("has a rail for two, with the account row in its footer and nothing handed on", () => {
    render(frame([DOCS, SKILLS]));
    expect(screen.getByRole("link", { name: "Documents" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Skills" })).toBeTruthy();
    expect(screen.getByText("no account here")).toBeTruthy();
    expect(screen.getByRole("button", { name: "ada@example.com" })).toBeTruthy();
    expect(screen.queryByText("Markbase")).toBeNull();
    expect(screen.getByText("settings dialog")).toBeTruthy();
    const root = screen.getByTestId("page").closest("[style]") as HTMLElement;
    expect(root.style.getPropertyValue("--rail-w")).toBe("3rem");
    expect(root.style.getPropertyValue("--traffic-light-inset")).toBe("28px");
  });

  it("counts a flagged entry only once its flag is on for this person", async () => {
    render(frame([DOCS, FLAGGED]));
    expect(screen.queryByRole("link", { name: "Documents" })).toBeNull();
    cleanup();
    answer = Promise.resolve({ flags: ["connections"] });
    render(frame([DOCS, FLAGGED]));
    expect(await screen.findByRole("link", { name: "Connections" })).toBeTruthy();
    await act(async () => {});
  });
});

describe("useShellChrome", () => {
  it("is nothing outside a frame", () => {
    render(<Page />);
    expect(screen.getByText("no account here")).toBeTruthy();
  });
});
