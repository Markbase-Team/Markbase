// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// The desktop app's main window and the Connections page: the path it is at
// draws the page while the `connections` flag is on, and the "not here yet"
// backstop while it is off; the rail opens it rather than tagging it "coming
// soon"; and the shell names the routes the docs feature asks
// for. The
// bridge, the docs surfaces and the flag are faked.

let flagOn = true;
vi.mock("@markbase/ui/flags", () => ({
  useFlag: () => flagOn,
  useFlags: () => (flagOn ? ["connections"] : []),
}));
vi.mock("@markbase/docs/ui", () => ({
  DocsShell: () => <p>documents surface</p>,
  ConnectionsPage: () => <p>connections page</p>,
}));
vi.mock("@markbase/ui/report-app-open", () => ({ ReportAppOpen: () => null }));
vi.mock("../src/renderer/dashboard/desktop-ports", () => ({ desktopDocsPorts: () => ({}) }));
vi.mock("../src/renderer/dashboard/dashboard.css", () => ({}));
vi.mock("../src/renderer/ipc-api", () => ({
  ipcApiTransport: () => async () => new Response(JSON.stringify({ owner_id: "u1", owner_name: "Ada" }), { status: 200 }),
}));
let rendered: ReactElement | null = null;
vi.mock("react-dom/client", () => ({
  createRoot: () => ({ render: (el: ReactElement) => (rendered = el) }),
}));

process.env.MARKBASE_FEATURES_JSON = JSON.stringify([
  {
    id: "docs",
    sidebar: [
      { id: "documents", title: "Documents", href: "/dashboard/documents", icon: "FileText" },
      { id: "connections", title: "Connections", href: "/dashboard/connections", icon: "Plug", flag: "connections" },
    ],
  },
]);

beforeAll(async () => {
  window.matchMedia ??= (query: string): MediaQueryList =>
    ({ matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false }) as MediaQueryList;
  globalThis.ResizeObserver ??= class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
  const noop = () => {};
  Object.assign(window, {
    markbase: {
      kind: "dashboard",
      isDesktop: true,
      api: {},
      auth: { credentials: async () => ({ loggedIn: true }), signIn: noop, signOut: async () => {} },
      instance: {},
      agents: {},
      onOpenSettings: () => noop,
    },
  });
  document.body.innerHTML = '<div id="root"></div>';
  window.history.replaceState(null, "", "/dashboard/connections");
  await import("../src/renderer/dashboard/main");
});
afterEach(() => cleanup());

describe("the main window at /dashboard/connections", () => {
  it("draws the Connections page while the flag is on, and the rail opens it", async () => {
    flagOn = true;
    render(rendered!);
    expect(await screen.findByText("connections page")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Connections" }).getAttribute("href")).toBe("/dashboard/connections");
    expect(screen.queryByText(/coming soon/i)).toBeNull();
  });

  it("says the page is not here while the flag is off, and the documents still open", async () => {
    flagOn = false;
    render(rendered!);
    expect(await screen.findByText(/isn.t in the desktop app yet/)).toBeTruthy();
    act(() => window.history.pushState(null, "", "/dashboard/documents"));
    expect(await screen.findByText("documents surface")).toBeTruthy();
    act(() => window.history.pushState(null, "", "/dashboard/connections"));
  });
});

describe("DesktopNavigation", () => {
  it("names the Documents and Connections routes the docs feature asks for", async () => {
    const { DesktopNavigation } = await import("../src/renderer/dashboard/desktop-navigation");
    const { useNavigation } = await import("@markbase/ui/navigation");
    function Routes() {
      const { routes } = useNavigation();
      return (
        <p>
          {routes.connections()} {routes.connections("v 1")} {routes.documents()} {routes.documents("v 1")}
        </p>
      );
    }
    render(
      <DesktopNavigation>
        <Routes />
      </DesktopNavigation>
    );
    expect(screen.getByText("/dashboard/connections /dashboard/connections?vault=v%201 /dashboard/documents /dashboard/documents?vault=v%201")).toBeTruthy();
  });
});
