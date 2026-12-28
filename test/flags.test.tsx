// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MeFlags } from "@markbase/shared/flags";

// Feature flags in the UI: one request for the caller's flags, shared by every
// gate, off until it answers and off if it fails; and the rail, which lists an
// entry that names a flag only once that flag is on.

let answer: Promise<MeFlags>;
let peeked: MeFlags | undefined;
const asked: string[] = [];
vi.mock("../src/app-cache", () => ({
  cachedGet: (url: string) => {
    asked.push(url);
    return answer;
  },
  peekGet: () => peeked,
}));

const { FLAGS_URL, useFlag, useFlags } = await import("../src/flags");
const { AppRail } = await import("../src/app-rail");
const { NavigationProvider } = await import("../src/navigation");
const { SidebarProvider } = await import("../src/sidebar");

beforeEach(() => {
  asked.length = 0;
  peeked = undefined;
  answer = Promise.resolve({ flags: ["runbooks"] });
  window.matchMedia ??= (query: string): MediaQueryList =>
    ({ matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false }) as MediaQueryList;
  globalThis.ResizeObserver ??= class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
});
afterEach(() => cleanup());

function Gate() {
  return <p>{useFlag("runbooks") ? "on" : "off"}</p>;
}

describe("useFlag", () => {
  it("is off until the flags come back, then on when they name it", async () => {
    render(<Gate />);
    expect(screen.getByText("off")).toBeTruthy();
    expect(await screen.findByText("on")).toBeTruthy();
    expect(asked).toEqual([FLAGS_URL]);
  });

  it("starts from flags already asked for", () => {
    peeked = { flags: ["runbooks"] };
    answer = new Promise(() => {});
    render(<Gate />);
    expect(screen.getByText("on")).toBeTruthy();
  });

  it("stays off when the answer names nothing, or fails", async () => {
    answer = Promise.resolve({} as MeFlags);
    const first = render(<Gate />);
    await act(async () => {});
    expect(screen.getByText("off")).toBeTruthy();
    first.unmount();
    answer = Promise.reject(new Error("offline"));
    render(<Gate />);
    await act(async () => {});
    expect(screen.getByText("off")).toBeTruthy();
  });

  it("ignores an answer that lands after it has gone", async () => {
    let land: (f: MeFlags) => void = () => {};
    answer = new Promise((resolve) => (land = resolve));
    function All() {
      return <p>{useFlags().join(",") || "none"}</p>;
    }
    const { unmount } = render(<All />);
    unmount();
    await act(async () => land({ flags: ["runbooks"] }));
    expect(screen.queryByText("runbooks")).toBeNull();
  });
});

function Link({ href, children, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; children: ReactNode }) {
  return (
    <a href={href} {...rest}>
      {children}
    </a>
  );
}

function rail() {
  return (
    <NavigationProvider value={{ pathname: "/", searchParams: new URLSearchParams(), push: () => {}, refresh: () => {}, routes: {} as never, Link }}>
      <SidebarProvider open={false}>
        <AppRail
          entries={[
            { id: "documents", title: "Documents", href: "/dashboard/documents", icon: "FileText" },
            { id: "connections", title: "Connections", href: "/dashboard/documents/connections", icon: "Plug", flag: "runbooks" },
          ]}
        />
      </SidebarProvider>
    </NavigationProvider>
  );
}

describe("AppRail", () => {
  it("shows the logo above the first entry", () => {
    render(rail());
    const logo = screen.getByRole("img", { name: "Markbase" });
    expect(logo.getAttribute("src")).toBe("/markbase-logo.png");
    const docs = screen.getByRole("link", { name: "Documents" });
    expect(logo.compareDocumentPosition(docs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("lists a flagged entry once its flag is on", async () => {
    render(rail());
    expect(screen.getByRole("link", { name: "Documents" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Connections" })).toBeNull();
    expect((await screen.findByRole("link", { name: "Connections" })).getAttribute("href")).toBe("/dashboard/documents/connections");
  });

  it("stays an icon rail when hovered, each icon named in a tooltip", async () => {
    render(rail());
    const docs = screen.getByRole("link", { name: "Documents" });
    const sidebar = document.querySelector('[data-side="left"][data-state]') as HTMLElement;
    fireEvent.mouseEnter(sidebar);
    expect(sidebar.getAttribute("data-state")).toBe("collapsed");
    await act(async () => {
      fireEvent.pointerMove(docs);
      fireEvent.focus(docs);
    });
    expect((await screen.findByRole("tooltip")).textContent).toContain("Documents");
  });

  // `data-active:` matches the attribute being there at all, "false" included,
  // where a shell does not load shadcn's own variant: every icon sat on a tile.
  it("marks no entry active, so none is tinted", () => {
    render(rail());
    expect(screen.getByRole("link", { name: "Documents" }).hasAttribute("data-active")).toBe(false);
  });

  it("never lists it for someone the flag is off for", async () => {
    answer = Promise.resolve({ flags: [] });
    render(rail());
    await act(async () => {});
    expect(screen.queryByRole("link", { name: "Connections" })).toBeNull();
  });
});
