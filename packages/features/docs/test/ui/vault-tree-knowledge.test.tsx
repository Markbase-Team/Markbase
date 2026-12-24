// @vitest-environment jsdom
import "./setup";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PromptProvider } from "@markbase/ui/prompt-dialog";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DocMeta } from "../../src/ui/vault-tree";
import { fakeNavigation, withNavigation } from "./fakes";

// The Knowledge folder in the tree: first, there to drop on while it is empty,
// and only where the vault has a dream to read it.

const DOCS: DocMeta[] = [
  { id: "d1", title: "Fleet", path: "Fleet.md", version: 1, updated_at: "2026-12-24T00:00:00Z" },
  { id: "d2", title: "Deploys", path: "Apps/Deploys.md", version: 1, updated_at: "2026-12-24T00:00:00Z" },
];
let dream: (() => Promise<Response>) | null = null;
const request = vi.fn(async (path: string, _init?: RequestInit): Promise<Response> => {
  if (path.endsWith("/dream")) return dream!();
  return Response.json({ docs: DOCS });
});
vi.mock("@markbase/shared/api-client", () => ({ api: { request: (path: string, init?: RequestInit) => request(path, init), json: vi.fn() } }));

const { VaultTree } = await import("../../src/ui/vault-tree");
const { invalidateCache } = await import("@markbase/ui/app-cache");

const show = async (vaultId = "v1") => {
  render(withNavigation(fakeNavigation(), <PromptProvider><VaultTree vaultId={vaultId} variant="sidebar" onOpenDoc={() => {}} /></PromptProvider>));
  await screen.findByText("Fleet");
  await act(async () => {});
};

beforeEach(() => {
  invalidateCache();
  request.mockClear();
  dream = async () => Response.json({ available: true, state: "never" });
});

describe("the Knowledge folder in the tree", () => {
  it("comes first while empty, and takes a document dropped on it", async () => {
    await show();
    await screen.findByText("Read by dream");
    const folders = screen.getAllByRole("button", { expanded: true }).map((b) => b.textContent);
    expect(folders).toEqual(["KnowledgeRead by dream", "Apps"]);
    // Renamed or deleted it would stop being what the dream reads.
    expect(screen.queryByLabelText("Rename folder Knowledge")).toBeNull();
    expect(screen.getByLabelText("Rename folder Apps")).toBeTruthy();

    fireEvent.dragStart(screen.getByText("Knowledge").closest("div")!);
    fireEvent.drop(screen.getByText("Apps").closest("div")!);
    expect(request.mock.calls.some(([, init]) => init?.method === "PATCH")).toBe(false);

    // The rows stay the same elements through a drag, or the browser drops on nothing.
    const [row, folder] = [screen.getByText("Fleet").closest("li")!, screen.getByText("Knowledge").closest("div")!];
    fireEvent.dragStart(row);
    fireEvent.dragOver(folder);
    expect([row.isConnected, folder.isConnected]).toEqual([true, true]);
    fireEvent.drop(folder);
    await waitFor(() => expect(request).toHaveBeenCalledWith("/api/v1/docs/d1", expect.objectContaining({ method: "PATCH", body: '{"path":"Knowledge/Fleet.md"}' })));
    await act(async () => {});
  });

  it("is not there without a dream, when nobody answers, or for documents shared with you", async () => {
    dream = async () => Response.json({ available: false });
    await show("v2");
    expect(screen.queryByText("Knowledge")).toBeNull();
    dream = async () => Response.json({}, { status: 502 });
    await show("v3").catch(() => {});
    expect(screen.queryByText("Knowledge")).toBeNull();
    request.mockClear();
    const { SHARED_SCOPE } = await import("../../src/ui/scope");
    render(withNavigation(fakeNavigation(), <PromptProvider><VaultTree vaultId={SHARED_SCOPE} onOpenDoc={() => {}} /></PromptProvider>));
    await act(async () => {});
    expect(request.mock.calls.some(([path]) => path.endsWith("/dream"))).toBe(false);
  });
});
