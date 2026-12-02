// @vitest-environment jsdom
import "./setup";
import { render, waitFor } from "@testing-library/react";
import { useEffect, useState, type ReactNode } from "react";
import { PromptProvider } from "@markbase/ui/prompt-dialog";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { browserDocsPorts } from "../../src/ui/ports";
import { fakeNavigation, withNavigation } from "./fakes";

// Which vault the documents surface remembers as the one the person is in: the
// vault the URL names, never the first-vault stand-in it shows before the URL
// names one. That stand-in used to overwrite the stored vault, so opening the
// surface without ?vault always fell back to the first vault, and so did
// restoring the stand-in's tabs, which wrote it into the address bar after
// the remembered vault. The navigation here follows the address bar the way
// a shell's does; storage and the API are faked.

vi.mock("../../src/funnels", () => ({ docsFunnel: { track: () => {} } }));
const stored = new Map<string, string>();
vi.mock("../../src/ui/local-store", async (real) => ({
  ...(await real<typeof import("../../src/ui/local-store")>()),
  readLocal: (k: string) => stored.get(k) ?? null,
  writeLocal: (k: string, v: string) => stored.set(k, v),
}));

const { DocsShell } = await import("../../src/ui/docs-shell");

const VAULTS = [
  { id: "v1", name: "Work" },
  { id: "v2", name: "Personal" },
];

beforeEach(() => {
  stored.clear();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      const url = new URL(input, "http://localhost");
      const body = url.pathname === "/api/v1/vaults" ? { vaults: VAULTS } : url.pathname === "/api/v1/me/profile" ? { connect_modal_seen: true } : { docs: [], tabs: [], items: [] };
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    })
  );
});
afterEach(() => vi.unstubAllGlobals());

/** A navigation that, like the shells', re-reads the address bar when it is written. */
function LiveNavigation({ children }: { children: ReactNode }) {
  const [search, setSearch] = useState(window.location.search);
  useEffect(() => {
    const { replaceState, pushState } = window.history;
    const sync = () => setSearch(window.location.search);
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
  return withNavigation(fakeNavigation(search.replace(/^\?/, ""), { pathname: "/dashboard/documents" }), children);
}

function shell(search: string) {
  window.history.replaceState(null, "", `/dashboard/documents${search ? `?${search}` : ""}`);
  return (
    <LiveNavigation>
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
    </LiveNavigation>
  );
}

describe("the documents surface's focused vault", () => {
  it("is remembered as the vault the URL names", async () => {
    render(shell("vault=v2"));
    await waitFor(() => expect(stored.get("mb:focusedVault")).toBe("v2"));
  });

  it("is not overwritten by the first vault before the URL names one", async () => {
    stored.set("mb:focusedVault", "v2");
    render(shell(""));
    await waitFor(() => expect(window.location.search).toBe("?vault=v2"));
    // Long enough for the tabs to be restored, which is what used to put the
    // first vault back in the address.
    await new Promise((r) => setTimeout(r, 100));
    expect(window.location.search).toBe("?vault=v2");
    expect(stored.get("mb:focusedVault")).toBe("v2");
  });
});
