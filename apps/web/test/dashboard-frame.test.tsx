// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// The dashboard's frame on the website. Today's build ships one feature, so
// there is no rail: the signed-in person's row (Settings, then Log out) and
// the brand are handed to the feature's own sidebar. Inside an AI app's card
// there is no account row at all. Next, Supabase and the server lookups are
// faked; the page stands in for the documents sidebar.

const router = { push: vi.fn(), refresh: vi.fn() };
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/dashboard/documents",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/image", () => ({ default: ({ alt }: { alt: string }) => <img alt={alt} /> }));
vi.mock("next/link", () => ({ default: ({ children, ...p }: { children: React.ReactNode; href: string }) => <a {...p}>{children}</a> }));
const signOut = vi.fn(async () => ({}));
vi.mock("@/lib/supabase/client", () => ({ createSupabaseBrowserClient: () => ({ auth: { signOut } }) }));
vi.mock("@/lib/supabase/server", () => ({ getCurrentUser: async () => ({ email: "ada@example.com" }) }));
vi.mock("@/lib/instance-url", () => ({ instanceUrl: async () => "https://markbase.so" }));
let embed = false;
vi.mock("@/lib/embed-mode", () => ({ inEmbedFrame: async () => embed }));
vi.mock("@/generated/feature-slots", () => ({ FEATURE_SIDEBAR_SLOTS: {}, FEATURE_PROVIDERS: [] }));
vi.mock("@/components/prompt-dialog-mount", () => ({ PromptDialogMount: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@markbase/ui/report-app-open", () => ({ ReportAppOpen: () => null }));
vi.mock("@markbase/ui/display-name-field", () => ({ DisplayNameField: () => null }));
vi.mock("@markbase/ui/join-link", () => ({ JoinLinkField: () => null }));
vi.mock("@markbase/ui/flags", () => ({ useFlags: () => [], useFlag: () => false }));

process.env.MARKBASE_FEATURES_JSON = JSON.stringify([
  { id: "docs", sidebar: [{ id: "documents", title: "Documents", href: "/dashboard/documents", icon: "FileText" }] },
]);

const { default: DashboardLayout } = await import("../src/app/dashboard/layout");
const { useShellChrome } = await import("@markbase/ui/shell-chrome");

function Page() {
  const { account, brand } = useShellChrome();
  return (
    <section>
      <header data-testid="brand">{brand}</header>
      {account ? <footer data-testid="account">{account}</footer> : <p>no account row</p>}
    </section>
  );
}

beforeAll(() => {
  window.matchMedia ??= (query: string): MediaQueryList =>
    ({ matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false }) as MediaQueryList;
  globalThis.ResizeObserver ??= class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.hasPointerCapture ??= () => false;
});
beforeEach(() => {
  embed = false;
  router.push.mockClear();
  signOut.mockClear();
});
afterEach(() => cleanup());

describe("the dashboard frame", () => {
  it("has no rail with one feature, and hands the account row and brand to the page", async () => {
    render(await DashboardLayout({ children: <Page /> }));
    expect(screen.queryByRole("link", { name: "Documents" })).toBeNull();
    expect(screen.getByTestId("brand").textContent).toBe("Markbase");
    expect(screen.getByTestId("account").textContent).toContain("ada@example.com");
  });

  it("opens Settings from the account row, and logs out from there", async () => {
    render(await DashboardLayout({ children: <Page /> }));
    const row = screen.getByRole("button", { name: /ada@example.com/ });
    row.focus();
    fireEvent.keyDown(row, { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Settings" }));
    expect(await screen.findByText("Signed in as ada@example.com")).toBeTruthy();
    // The menu closed behind the dialog, so nothing is left to swallow a click.
    expect(screen.queryByRole("menu")).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Log out" }));
    });
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(router.push).toHaveBeenCalledWith("/login");
  });

  it("has no account row inside an AI app's card", async () => {
    embed = true;
    render(await DashboardLayout({ children: <Page /> }));
    expect(screen.getByText("no account row")).toBeTruthy();
    expect(screen.getByTestId("brand").textContent).toBe("");
  });
});
