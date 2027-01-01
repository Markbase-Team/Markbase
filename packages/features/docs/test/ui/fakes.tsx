import { useEffect, useState, type AnchorHTMLAttributes, type ReactNode } from "react";
import { NavigationProvider, type Navigation } from "@markbase/ui/navigation";
import { vi } from "vitest";
import {
  DocsPortsProvider,
  browserDocsPorts,
  type AgentSignInEvent,
  type DefaultOpenerPort,
  type DocsPorts,
  type FolderCheck,
  type MountResult,
  type MountedVault,
  type VaultsPort,
} from "../../src/ui/ports";

/** A desktop's vaults port, every call a mock the test can steer. */
export function fakeVaultsPort(over: Partial<VaultsPort> = {}): VaultsPort {
  return {
    mounted: vi.fn(async (): Promise<MountedVault[]> => []),
    unmounted: vi.fn(async (): Promise<string[]> => []),
    mount: vi.fn(async (): Promise<MountResult> => ({ ok: true, dir: "/Users/me/Markbase/Work" })),
    unmount: vi.fn(async () => ({ ok: true })),
    checkFolder: vi.fn(async (name: string, dir?: string): Promise<FolderCheck> => ({
      dir: dir ?? `/Users/me/Markbase/${name}`,
      markdown: 0,
    })),
    chooseFolder: vi.fn(async () => ({ canceled: true })),
    firstMountOffered: vi.fn(async () => false),
    markFirstMountOffered: vi.fn(async () => {}),
    onMountRequest: vi.fn(() => () => {}),
    index: vi.fn(async () => null),
    onProgress: vi.fn(() => () => {}),
    onDocsChanged: vi.fn(() => () => {}),
    ...over,
  };
}

/** A desktop's default-opener port: something to ask, and a Mac that says yes. */
export function fakeDefaultOpenerPort(over: Partial<DefaultOpenerPort> = {}): DefaultOpenerPort {
  return {
    status: vi.fn(async () => "ask" as const),
    markAnswered: vi.fn(async () => {}),
    accept: vi.fn(async () => true),
    ...over,
  };
}

/** Signing in to Claude on a desktop; `emit` says how it is going. */
export function fakeSignIn(loggedIn = false) {
  const heard = new Set<(e: AgentSignInEvent) => void>();
  return {
    status: vi.fn(async () => ({ loggedIn })),
    start: vi.fn(),
    submitCode: vi.fn(),
    cancel: vi.fn(),
    onEvent: (cb: (e: AgentSignInEvent) => void) => {
      heard.add(cb);
      return () => void heard.delete(cb);
    },
    emit: (e: AgentSignInEvent) => heard.forEach((cb) => cb(e)),
  };
}

export function withPorts(ports: Partial<DocsPorts>, children: ReactNode) {
  return <DocsPortsProvider value={{ ...browserDocsPorts, ...ports }}>{children}</DocsPortsProvider>;
}

function FakeLink({ href, children, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; children: ReactNode }) {
  return (
    <a href={href} {...rest}>
      {children}
    </a>
  );
}

/** A shell's navigation: `push` a mock, the query from `search`, the routes the docs feature names. */
export function fakeNavigation(search = "", over: Partial<Navigation> = {}): Navigation {
  return {
    pathname: "/dashboard/documents",
    searchParams: new URLSearchParams(search),
    push: vi.fn(),
    refresh: () => {},
    routes: { webhooks: (vaultId: string) => `/webhooks?vault=${vaultId}`, permissions: () => "/permissions" },
    Link: FakeLink,
    ...over,
  };
}

export function withNavigation(nav: Navigation, children: ReactNode) {
  return <NavigationProvider value={nav}>{children}</NavigationProvider>;
}

/** A navigation that, like the shells', re-reads the address bar when it is written. */
export function LiveNavigation({ children }: { children: ReactNode }) {
  const [search, setSearch] = useState(window.location.search);
  const [pathname, setPathname] = useState(window.location.pathname);
  useEffect(() => {
    const { replaceState, pushState } = window.history;
    const sync = () => {
      setSearch(window.location.search);
      setPathname(window.location.pathname);
    };
    window.history.replaceState = function (this: History, ...a: Parameters<History["replaceState"]>) {
      replaceState.apply(this, a);
      sync();
    };
    window.history.pushState = function (this: History, ...a: Parameters<History["pushState"]>) {
      pushState.apply(this, a);
      sync();
    };
    return () => {
      window.history.replaceState = replaceState;
      window.history.pushState = pushState;
    };
  }, []);
  return withNavigation(fakeNavigation(search.replace(/^\?/, ""), { pathname }), children);
}
