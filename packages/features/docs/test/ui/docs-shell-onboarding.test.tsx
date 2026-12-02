// @vitest-environment jsdom
import "./setup";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { NavigationProvider, type Navigation } from "@markbase/ui/navigation";
import { PromptProvider } from "@markbase/ui/prompt-dialog";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { browserDocsPorts } from "../../src/ui/ports";

// The documents shell with the onboarding in it, against a fake API: a new
// account gets "Create your first vault" then "Connect an agent" in one
// modal, and the modal carries on when the empty state becomes the full one.

vi.mock("../../src/funnels", () => ({ docsFunnel: { track: () => {} } }));

const { DocsShell } = await import("../../src/ui/docs-shell");
const { resetOnboardingForTests } = await import("../../src/ui/onboarding-flow");

type Handler = (url: URL, init?: RequestInit) => object;
let vaultsList: { id: string; name: string }[] = [];
const posts: string[] = [];

const routes: Record<string, Handler> = {
  "/api/v1/vaults": (_u, init) => {
    if (init?.method === "POST") {
      posts.push("/api/v1/vaults");
      const vault = { id: "v1", name: "First Vault" };
      vaultsList = [vault];
      return { vault };
    }
    return { vaults: vaultsList };
  },
  "/api/v1/me/profile": () => ({ connect_modal_seen: false }),
  "/api/v1/me/connect-modal": () => {
    posts.push("/api/v1/me/connect-modal");
    return { connect_modal_seen: true };
  },
};

beforeEach(() => {
  resetOnboardingForTests();
  vaultsList = [];
  posts.length = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(input, "http://localhost");
      const body = routes[url.pathname]?.(url, init) ?? { docs: [], tabs: [], items: [] };
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    })
  );
});
afterEach(() => vi.unstubAllGlobals());

function Link({ href, children, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; children: ReactNode }) {
  return (
    <a href={href} {...rest}>
      {children}
    </a>
  );
}

const navigation: Navigation = {
  pathname: "/dashboard/documents",
  searchParams: new URLSearchParams(""),
  push: () => {},
  refresh: () => {},
  routes: { documents: () => "/dashboard/documents", connections: () => "/dashboard/connections" },
  Link,
};

describe("DocsShell onboarding", () => {
  it("a new account: create the first vault, then connect, in one modal", async () => {
    render(
      <NavigationProvider value={navigation}>
        <PromptProvider>
          <DocsShell
            userId="u1"
            userName="Ada"
            routing={{ docUrl: (doc, vault) => `/dashboard/documents${doc ? `/${doc}` : ""}${vault ? `?vault=${vault}` : ""}`, idFromPath: () => null }}
            ports={browserDocsPorts}
          >
            <div />
          </DocsShell>
        </PromptProvider>
      </NavigationProvider>
    );
    expect(await screen.findByText("Step 1 of 2")).toBeTruthy();
    const modal = within(screen.getByRole("dialog"));
    expect(modal.getByText("Create your first vault")).toBeTruthy();
    fireEvent.click(modal.getByText("Create vault"));
    expect(await screen.findByText("Step 2 of 2")).toBeTruthy();
    expect(within(screen.getByRole("dialog")).getByText("Connect an agent")).toBeTruthy();
    await waitFor(() => expect(posts).toEqual(["/api/v1/vaults", "/api/v1/me/connect-modal"]));
    await act(async () => {});
  });
});
