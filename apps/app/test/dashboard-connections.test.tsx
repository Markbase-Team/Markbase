// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// The desktop app's main window and Connections: a tab of the documents
// surface, so its path draws that surface; the rail lists it to everyone (and
// opens it, rather than tagging it "coming soon"); and the shell names the
// route the docs feature asks for. The bridge and the docs surface are faked.

vi.mock("@markbase/ui/flags", () => ({
  useFlag: () => false,
  useFlags: () => [],
}));
vi.mock("@markbase/docs/ui", () => ({
  DocsShell: () => <p>documents surface</p>,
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
      { id: "connections", title: "Connections", href: "/dashboard/documents/connections", icon: "Plug" },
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
  window.history.replaceState(null, "", "/dashboard/documents/connections");
  await import("../src/renderer/dashboard/main");
});
afterEach(() => cleanup());

describe("the main window at /dashboard/documents/connections", () => {
  it("draws the documents surface, and the rail lists Connections with no flag on", async () => {
    render(rendered!);
    expect(await screen.findByText("documents surface")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Connections" }).getAttribute("href")).toBe("/dashboard/documents/connections");
    expect(screen.queryByText(/coming soon/i)).toBeNull();
  });
});

describe("DesktopNavigation", () => {
  it("names the Connections route the docs feature asks for", async () => {
    const { DesktopNavigation } = await import("../src/renderer/dashboard/desktop-navigation");
    const { useNavigation } = await import("@markbase/ui/navigation");
    function Routes() {
      const { routes } = useNavigation();
      return (
        <p>
          {routes.connections()} {routes.connections("v 1")}
        </p>
      );
    }
    render(
      <DesktopNavigation>
        <Routes />
      </DesktopNavigation>
    );
    expect(screen.getByText("/dashboard/documents/connections /dashboard/documents/connections?vault=v%201")).toBeTruthy();
  });
});
