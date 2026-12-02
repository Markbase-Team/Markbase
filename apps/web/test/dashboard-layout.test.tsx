// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// The dashboard's frame on the website: the rail is always an icon rail,
// held closed so neither hovering nor ⌘/Ctrl+B opens it, and every icon,
// the account row's included, names itself in a tooltip. Next, Supabase and
// the server lookups are faked.

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/dashboard/documents",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/link", () => ({ default: ({ children, ...p }: { children: React.ReactNode; href: string }) => <a {...p}>{children}</a> }));
vi.mock("@/lib/supabase/client", () => ({ createSupabaseBrowserClient: () => ({ auth: { signOut: async () => ({}) } }) }));
vi.mock("@/lib/supabase/server", () => ({ getCurrentUser: async () => ({ email: "ada@example.com" }) }));
vi.mock("@/lib/instance-url", () => ({ instanceUrl: async () => "https://markbase.so" }));
vi.mock("@/lib/embed-mode", () => ({ inEmbedFrame: async () => false }));
vi.mock("@/generated/feature-slots", () => ({ FEATURE_SIDEBAR_SLOTS: {}, FEATURE_PROVIDERS: [] }));
vi.mock("@/components/prompt-dialog-mount", () => ({ PromptDialogMount: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@markbase/ui/report-app-open", () => ({ ReportAppOpen: () => null }));
vi.mock("@markbase/ui/display-name-field", () => ({ DisplayNameField: () => null }));
vi.mock("@markbase/ui/join-link", () => ({ JoinLinkField: () => null }));
vi.mock("@markbase/ui/flags", () => ({ useFlags: () => ["connections"], useFlag: () => true }));

process.env.MARKBASE_FEATURES_JSON = JSON.stringify([
  {
    id: "docs",
    sidebar: [
      { id: "documents", title: "Documents", href: "/dashboard/documents", icon: "FileText" },
      { id: "connections", title: "Connections", href: "/dashboard/documents/connections", icon: "Plug", flag: "connections" },
    ],
  },
]);

const { default: DashboardLayout } = await import("../src/app/dashboard/layout");

beforeAll(() => {
  window.matchMedia ??= (query: string): MediaQueryList =>
    ({ matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false }) as MediaQueryList;
  globalThis.ResizeObserver ??= class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
});
afterEach(() => cleanup());

describe("the dashboard's rail", () => {
  it("lists Documents and Connections, and stays closed when hovered or toggled", async () => {
    render(await DashboardLayout({ children: <p>page</p> }));
    expect(screen.getByRole("link", { name: "Documents" }).getAttribute("href")).toBe("/dashboard/documents");
    expect(screen.getByRole("link", { name: "Connections" }).getAttribute("href")).toBe("/dashboard/documents/connections");
    const sidebar = document.querySelector('[data-side="left"][data-state]') as HTMLElement;
    fireEvent.mouseEnter(sidebar);
    fireEvent.keyDown(window, { key: "b", metaKey: true });
    expect(sidebar.getAttribute("data-state")).toBe("collapsed");
  });

  it("names the account row in a tooltip", async () => {
    render(await DashboardLayout({ children: <p>page</p> }));
    const row = screen.getByRole("button", { name: /ada@example.com/ });
    await act(async () => {
      fireEvent.pointerMove(row);
      fireEvent.focus(row);
    });
    expect((await screen.findByRole("tooltip")).textContent).toContain("ada@example.com");
  });
});
