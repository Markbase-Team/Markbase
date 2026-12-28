// @vitest-environment jsdom
import "./setup";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { PromptProvider } from "@markbase/ui/prompt-dialog";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TOUR_DOC_PATH } from "@markbase/shared/docs";
import { browserDocsPorts } from "../../src/ui/ports";
import { LiveNavigation } from "./fakes";

// The documents shell with the onboarding in it, against a fake API: a new
// account's vault is made for it, the tour opens its first document, and the
// connect step follows, carrying on when the empty state becomes the full one.

vi.mock("../../src/funnels", () => ({ docsFunnel: { track: () => {} } }));

// The editor itself needs a Supabase project; what is in the document is not asked here.
vi.mock("../../src/ui/docs-workspace", () => ({ DocsWorkspace: () => null }));
vi.mock("../../src/ui/onboarding-tour", () => ({
  OnboardingTour: ({ docTitle, onDoc, part, onLast, onDone }: { docTitle: string; onDoc: boolean; part: string; onLast: () => void; onDone: () => void }) =>
    part === "waiting" ? null : <button type="button" onClick={part === "document" ? onLast : onDone}>{part === "document" ? `tour of ${docTitle}, ${onDoc ? "open" : "not open"}` : "the agent button"}</button>,
}));

const { DocsShell } = await import("../../src/ui/docs-shell");
const { resetOnboardingForTests } = await import("../../src/ui/onboarding-flow");

type Handler = (url: URL, init?: RequestInit) => object;
let vaultsList: { id: string; name: string }[] = [];
const posts: string[] = [];

const routes: Record<string, Handler> = {
  "/api/v1/vaults": () => ({ vaults: vaultsList }),
  "/api/v1/me/first-vault": () => {
    posts.push("/api/v1/me/first-vault");
    vaultsList = [{ id: "v1", name: "My Vault" }];
    return { vault: vaultsList[0] };
  },
  "/api/v1/docs": (url) => ({ docs: url.searchParams.get("vault") === "v1" ? [{ id: "d1", title: "What you can do with Markbase", path: TOUR_DOC_PATH, vault_id: "v1" }] : [] }),
  "/api/v1/me/profile": () => ({ connect_modal_seen: false }),
  "/api/v1/me/dream-credit": () => ({ credit: { state: "open", left: 25, total: 25, ends_at: new Date(Date.now() + 5 * 86_400_000).toISOString() }, introduce: [], dreams: [] }),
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

describe("DocsShell onboarding", () => {
  it("a new account: a vault made for it, the tour in its first document, dreams, then connect", async () => {
    window.history.replaceState(null, "", "/dashboard/documents");
    render(
      <LiveNavigation>
        <PromptProvider>
          <DocsShell
            userId="u1"
            userName="Ada"
            routing={{ docUrl: (doc, vault) => `/dashboard/documents${doc ? `/${doc}` : ""}${vault ? `?vault=${vault}` : ""}`, idFromPath: (path) => path.split("/")[3] ?? null }}
            ports={browserDocsPorts}
          >
            <div />
          </DocsShell>
        </PromptProvider>
      </LiveNavigation>
    );
    expect(screen.queryByText("Create your first vault")).toBeNull();
    fireEvent.click(await screen.findByText("tour of What you can do with Markbase, open"));
    const dream = within(await screen.findByTestId("dream-intro"));
    expect(posts).toEqual(["/api/v1/me/first-vault"]);
    fireEvent.click(dream.getByText("Got it"));
    fireEvent.click(await screen.findByText("the agent button"));
    expect(within(await screen.findByRole("dialog")).getByText("Do this with your own agent")).toBeTruthy();
    await waitFor(() => expect(posts).toEqual(["/api/v1/me/first-vault", "/api/v1/me/connect-modal"]));
    await act(async () => {});
  });
});
