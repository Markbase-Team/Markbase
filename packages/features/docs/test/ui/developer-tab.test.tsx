// @vitest-environment jsdom
import "./setup";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AccountKey } from "@markbase/shared/account-keys";
import { invalidateCache } from "@markbase/ui/app-cache";
import { SHARED_SCOPE } from "../../src/ui/scope";

// The Developer tab: the account's keys and what its dreams took, for a vault
// whose owner has dreams. The API is faked at fetch.

let starts: () => boolean;
let keys: AccountKey[] | "refused";
let credit: object | null;
const calls: { method: string; path: string; body?: string }[] = [];
function answer(method: string, path: string): object {
  if (path.endsWith("/runs")) return { starts: starts() };
  if (path === "/api/v1/me/dream-credit") return { credit, introduce: false, dreams: [{ id: "r1", vault: "Support", started_at: "2026-12-27T10:00:00Z", status: "completed", charged: 0.94 }] };
  if (path === "/api/admin/api-keys") return { token: "jsk_the_whole_key" };
  if (keys === "refused") throw new Error("offline");
  if (method === "DELETE") keys = keys.filter((k) => !path.endsWith(k.id));
  return { keys };
}
let origin: string | null;
vi.mock("../../src/ui/site-origin", () => ({ useSiteOrigin: () => origin }));
let desktop = false;
vi.mock("@markbase/shared/host", async (real) => ({ ...(await real<typeof import("@markbase/shared/host")>()), isDesktopApp: () => desktop }));

const { DeveloperTab } = await import("../../src/ui/developer-tab");
const { DocsPortsProvider, browserDocsPorts } = await import("../../src/ui/ports");

const openExternal = vi.fn();
const show = (vaultId: string | null = "v1") =>
  render(
    <DocsPortsProvider value={{ ...browserDocsPorts, links: { ...browserDocsPorts.links, openExternal } }}>
      <DeveloperTab vaultId={vaultId} />
    </DocsPortsProvider>
  );
const key = (id: string, over: Partial<AccountKey> = {}): AccountKey => ({ id, name: `Key ${id}`, key_prefix: "jsk_8fKqAAAA", last_used_at: null, created_at: "2026-12-01T00:00:00Z", access: "owner", ...over });

beforeEach(() => {
  vi.stubGlobal("fetch", async (url: string | URL | Request, init: RequestInit = {}) => {
    const path = new URL(String(url), "http://x").pathname;
    const method = init.method ?? "GET";
    calls.push({ method, path, body: init.body as string | undefined });
    return Response.json(answer(method, path));
  });
  invalidateCache();
  calls.length = 0;
  openExternal.mockClear();
  starts = () => true;
  keys = [key("k1", { name: "Support sync", last_used_at: new Date().toISOString() }), key("k2", { name: "Widget", access: "viewer" })];
  credit = { state: "open", left: 3.42, total: 5, ends_at: "2099-01-04T00:00:00Z" };
  origin = "https://notes.example.com";
  desktop = false;
});

describe("DeveloperTab", () => {
  it("shows nothing of the account where dreams are not on, nobody answers, or no vault of theirs is open", async () => {
    const off = /This page isn.t on for this vault/;
    for (const answer of [() => false, () => { throw new Error("offline"); }]) {
      starts = answer;
      invalidateCache();
      const { unmount } = show();
      expect(await screen.findByText(off)).toBeTruthy();
      unmount();
    }
    for (const vaultId of [null, SHARED_SCOPE]) {
      const { unmount } = show(vaultId);
      expect(screen.getByText(off)).toBeTruthy();
      unmount();
    }
    expect(calls.map((c) => c.path)).toEqual(["/api/v1/vaults/v1/runs", "/api/v1/vaults/v1/runs"]);
  });

  it("lists each key with its access and last use, and what each dream took", async () => {
    show();
    const rows = await screen.findAllByTestId("api-key");
    expect(rows.map((r) => r.textContent)).toEqual(["Support syncFull access · Used just now · jsk_8fKqAAAA…", "WidgetCan view · Never used · jsk_8fKqAAAA…"]);
    const dreams = await screen.findByTestId("dream-credit-settings");
    expect(within(dreams).getByRole("heading", { name: "Dreams" })).toBeTruthy();
    expect(dreams.textContent).toContain("$3.42");
    expect(dreams.textContent).toContain("$0.94");
  });

  it("opens the public docs", async () => {
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Read the docs" }));
    expect(openExternal).toHaveBeenCalledWith("https://notes.example.com/docs/api");
  });

  it("makes a key on the website and shows it once", async () => {
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Create key" }));
    const dialog = screen.getByTestId("create-key");
    const create = within(dialog).getByRole("button", { name: "Create key" });
    expect((create as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: " Nightly import " } });
    fireEvent.click(create);
    expect((await screen.findByTestId("new-key")).textContent).toBe("jsk_the_whole_key");
    expect(calls.find((c) => c.method === "POST")).toMatchObject({ path: "/api/admin/api-keys", body: JSON.stringify({ name: "Nightly import", capability: "owner" }) });
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByText("jsk_the_whole_key")).toBeNull();
  });

  it("sends the desktop app to the website to make one", async () => {
    desktop = true;
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Create key" }));
    expect(openExternal).toHaveBeenCalledWith("https://notes.example.com/dashboard/api-keys");
    expect(screen.queryByTestId("create-key")).toBeNull();
  });

  it("asks before it removes a key, and then it is gone from the list", async () => {
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Remove Widget" }));
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    fireEvent.click(within(screen.getByTestId("remove-key")).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(screen.getAllByTestId("api-key")).toHaveLength(1));
    expect(calls.find((c) => c.method === "DELETE")?.path).toBe("/api/v1/me/keys/k2");
  });

  it("says when there are no keys, and when they did not load", async () => {
    keys = [];
    const first = show();
    expect(await screen.findByText(/No keys yet/)).toBeTruthy();
    first.unmount();
    invalidateCache();
    keys = "refused";
    show();
    expect(await screen.findByText(/Couldn.t load your keys/)).toBeTruthy();
  });
});
