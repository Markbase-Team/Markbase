// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// The main window when the API refuses the app's key: a revoked or deleted
// key goes to sign-in, by the 401's status, though the server's sentence
// ("Invalid API key.") names no code. Any other failure is said as it is, with
// a retry. The bridge and the API's answer are faked.

let answer: { status: number; body: { error?: string; owner_id?: string; owner_name?: string } } | "bridge down" = { status: 401, body: { error: "Invalid API key." } };
const signIn = vi.fn(async () => {});
let waiting: string | null = null;
let tellUpdate: (version: string | null) => void = () => {};
const restart = vi.fn();

vi.mock("@markbase/ui/flags", () => ({ useFlag: () => false, useFlags: () => [] }));
vi.mock("@markbase/docs/ui", () => ({ DocsShell: ({ notice }: { notice?: ReactNode }) => (
    <div>
      <p>documents surface</p>
      {notice}
    </div>
  ),
 }));
vi.mock("@markbase/ui/report-app-open", () => ({ ReportAppOpen: () => null }));
vi.mock("../src/renderer/dashboard/desktop-ports", () => ({ desktopDocsPorts: () => ({}) }));
vi.mock("../src/renderer/dashboard/dashboard.css", () => ({}));
vi.mock("../src/renderer/ipc-api", () => ({
  ipcApiTransport: () => async () => {
    // The bridge itself can reject with something that is not an Error.
    if (answer === "bridge down") throw answer;
    return new Response(JSON.stringify(answer.body), { status: answer.status });
  },
}));
let rendered: ReactElement | null = null;
vi.mock("react-dom/client", () => ({
  createRoot: () => ({ render: (el: ReactElement) => (rendered = el) }),
}));

process.env.MARKBASE_FEATURES_JSON = JSON.stringify([
  { id: "docs", sidebar: [{ id: "documents", title: "Documents", href: "/dashboard/documents", icon: "FileText" }] },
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
      auth: { credentials: async () => ({ loggedIn: true }), signIn, signOut: async () => {} },
      instance: {},
      agent: {},
      agents: {},
      onOpenSettings: () => noop,
      updates: {
        waiting: async () => waiting,
        onChanged: (cb: (version: string | null) => void) => {
          tellUpdate = cb;
          return noop;
        },
        restart,
      },
    },
  });
  document.body.innerHTML = '<div id="root"></div>';
  window.history.replaceState(null, "", "/dashboard/documents");
  await import("../src/renderer/dashboard/main");
});
afterEach(() => cleanup());

describe("the main window when the API answers /api/v1/me", () => {
  it("goes to sign-in when the key is refused, not to a retry", async () => {
    answer = { status: 401, body: { error: "Invalid API key." } };
    signIn.mockClear();
    render(rendered!);
    await vi.waitFor(() => expect(signIn).toHaveBeenCalledTimes(1));
    expect(screen.queryByText("Couldn't reach Markbase")).toBeNull();
  });

  it("says any other failure as it is, with a retry that tries again", async () => {
    answer = { status: 500, body: { error: "Something went wrong on this Markbase instance." } };
    signIn.mockClear();
    render(rendered!);
    expect(await screen.findByText("Couldn't reach Markbase")).toBeTruthy();
    expect(screen.getByText("Something went wrong on this Markbase instance.")).toBeTruthy();
    expect(signIn).not.toHaveBeenCalled();
    answer = { status: 200, body: { owner_id: "u1", owner_name: "Ada" } };
    await act(async () => screen.getByRole("button", { name: "Try again" }).click());
    expect(await screen.findByText("documents surface")).toBeTruthy();
  });

  it("says a failure that is not an Error as it came", async () => {
    answer = "bridge down";
    render(rendered!);
    expect(await screen.findByText("bridge down")).toBeTruthy();
  });
});

describe("the update banner", () => {
  it("shows an update that was ready before the page, follows a newer one, and goes only when none waits", async () => {
    answer = { status: 200, body: { owner_id: "u1", owner_name: "Ada" } };
    waiting = "2.3.0";
    render(rendered!);
    expect(await screen.findByText("Markbase 2.3.0 is ready")).toBeTruthy();
    // Nothing to close it with: Restart is its one button.
    const banner = screen.getByText("Markbase 2.3.0 is ready").parentElement!;
    expect(banner.querySelectorAll("button")).toHaveLength(1);
    act(() => tellUpdate("2.4.0"));
    expect(screen.getByText("Markbase 2.4.0 is ready")).toBeTruthy();
    act(() => screen.getByRole("button", { name: "Restart to update" }).click());
    expect(restart).toHaveBeenCalledTimes(1);
    act(() => tellUpdate(null));
    expect(screen.queryByText(/is ready/)).toBeNull();
  });
});
