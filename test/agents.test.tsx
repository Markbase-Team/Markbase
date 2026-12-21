// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MeAgents } from "@markbase/shared/connect-links";

// The agents connected to the account: asked again when a reader mounts (at
// most every half minute), unknown until the answer, and unknown if it fails.
// And the rail's red dot on the entry that asks for an agent, shown only once
// the answer says there are none. The request is faked.

let answer: Promise<MeAgents>;
let peeked: MeAgents | undefined;
const asked: [string, number][] = [];
const listeners = new Set<() => void>();
vi.mock("../src/app-cache", () => ({
  refreshGet: (url: string, maxAge = 0) => {
    asked.push([url, maxAge]);
    return answer;
  },
  peekGet: () => peeked,
  cachedGet: async () => ({ flags: [] }),
  subscribeAppCache: (fn: () => void) => {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
}));
const sent: [string, string | undefined][] = [];
let refuse = false;
vi.mock("@markbase/shared/api-client", () => ({
  api: {
    json: async (path: string, init: { method?: string } = {}) => {
      sent.push([path, init.method]);
      if (refuse) throw new Error("Sign in first.");
      return { removed: 1 };
    },
  },
}));

const { AGENTS_URL, disconnectAgent, useConnectedAgents } = await import("../src/agents");
const { AppRail } = await import("../src/app-rail");
const { NavigationProvider } = await import("../src/navigation");
const { SidebarProvider } = await import("../src/sidebar");

beforeEach(() => {
  asked.length = 0;
  sent.length = 0;
  refuse = false;
  peeked = undefined;
  answer = Promise.resolve({ agents: [] });
  window.matchMedia ??= (query: string): MediaQueryList =>
    ({ matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false }) as MediaQueryList;
});
afterEach(() => cleanup());

function Shown() {
  const agents = useConnectedAgents();
  return <p>{agents === null ? "unknown" : agents.map((a) => a.agent).join(",") || "none"}</p>;
}

describe("useConnectedAgents", () => {
  it("is unknown until the answer, then the agents", async () => {
    answer = Promise.resolve({ agents: [{ agent: "chatgpt", last_used_at: null }] });
    render(<Shown />);
    expect(screen.getByText("unknown")).toBeTruthy();
    expect(await screen.findByText("chatgpt")).toBeTruthy();
    expect(asked).toEqual([[AGENTS_URL, 30_000]]);
  });

  it("starts from an answer already in memory, reads an empty answer as none, and stays unknown on a failure", async () => {
    peeked = { agents: [{ agent: "codex", last_used_at: null }] };
    answer = new Promise(() => {});
    const first = render(<Shown />);
    expect(screen.getByText("codex")).toBeTruthy();
    first.unmount();
    peeked = undefined;
    answer = Promise.resolve({} as MeAgents);
    const second = render(<Shown />);
    expect(await screen.findByText("none")).toBeTruthy();
    second.unmount();
    answer = Promise.reject(new Error("offline"));
    render(<Shown />);
    await act(async () => {});
    expect(screen.getByText("unknown")).toBeTruthy();
  });

  it("follows the cache, so a disconnect elsewhere shows at once", async () => {
    answer = Promise.resolve({ agents: [{ agent: "chatgpt", last_used_at: null }] });
    const { unmount } = render(<Shown />);
    expect(await screen.findByText("chatgpt")).toBeTruthy();
    peeked = { agents: [] };
    act(() => listeners.forEach((fn) => fn()));
    expect(screen.getByText("none")).toBeTruthy();
    peeked = undefined;
    act(() => listeners.forEach((fn) => fn()));
    expect(screen.getByText("none")).toBeTruthy();
    peeked = { agents: [{ agent: "cursor", last_used_at: null }] };
    act(() => listeners.forEach((fn) => fn()));
    peeked = {} as MeAgents;
    act(() => listeners.forEach((fn) => fn()));
    expect(screen.getByText("none")).toBeTruthy();
    unmount();
    expect(listeners.size).toBe(0);
  });

  it("disconnects an agent, then asks the server again; a refusal rejects", async () => {
    await disconnectAgent("codex");
    expect(sent).toEqual([[`${AGENTS_URL}/codex`, "DELETE"]]);
    expect(asked.at(-1)).toEqual([AGENTS_URL, 0]);
    refuse = true;
    await expect(disconnectAgent("codex")).rejects.toThrow("Sign in first.");
  });

  it("ignores an answer that lands after it has gone", async () => {
    let land: (a: MeAgents) => void = () => {};
    answer = new Promise((resolve) => (land = resolve));
    const { unmount } = render(<Shown />);
    unmount();
    await act(async () => land({ agents: [{ agent: "cursor", last_used_at: null }] }));
    expect(screen.queryByText("cursor")).toBeNull();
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
            { id: "connections", title: "Connections", href: "/dashboard/documents/connections", icon: "Plug", alert: "no-agents" },
          ]}
        />
      </SidebarProvider>
    </NavigationProvider>
  );
}

describe("the rail's red dot", () => {
  it("marks the entry that asks for an agent while none is connected", async () => {
    render(rail());
    expect(await screen.findByRole("img", { name: "No agent connected" })).toBeTruthy();
    expect(screen.getAllByRole("img", { name: "No agent connected" })).toHaveLength(1);
  });

  it("is gone once one is connected, and absent until the answer comes", async () => {
    answer = Promise.resolve({ agents: [{ agent: "claude", last_used_at: null }] });
    render(rail());
    expect(screen.queryByRole("img", { name: "No agent connected" })).toBeNull();
    await act(async () => {});
    expect(screen.queryByRole("img", { name: "No agent connected" })).toBeNull();
  });
});
