// @vitest-environment jsdom
import "./setup";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PromptProvider } from "@markbase/ui/prompt-dialog";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DocMeta } from "../../src/ui/vault-tree";
import { fakeNavigation, withNavigation } from "./fakes";

// The Knowledge folder in the tree: first, there to drop on while it is empty,
// and only where the vault has a dream to read it. Everything else is under
// Private, which is a heading and not a folder.

const DOCS: DocMeta[] = [
  { id: "d1", title: "Fleet", path: "Fleet.md", version: 1, updated_at: "2026-12-24T00:00:00Z" },
  { id: "d2", title: "Deploys", path: "Apps/Deploys.md", version: 1, updated_at: "2026-12-24T00:00:00Z" },
];
let docs = DOCS;
let dream: (() => Promise<Response>) | null = null;
const request = vi.fn(async (path: string, _init?: RequestInit): Promise<Response> => {
  if (path.endsWith("/dream")) return dream!();
  return Response.json({ docs });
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
  localStorage.clear();
  docs = DOCS;
  request.mockClear();
  dream = async () => Response.json({ available: true, state: "never" });
});

describe("the Knowledge folder in the tree", () => {
  it("comes first while empty, and takes a document dropped on it", async () => {
    await show();
    await screen.findByText("Read by dream");
    const folders = screen.getAllByRole("button", { expanded: true }).map((b) => b.textContent);
    expect(folders).toEqual(["KnowledgeRead by dream", "PrivateNot read by dream", "Apps"]);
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

  it("keeps the dream's files apart from the private ones, which fold away together", async () => {
    docs = [...DOCS, { id: "d3", title: "gpu fleet", path: "dream/gpu-fleet.md", version: 1, updated_at: "2026-12-24T00:00:00Z" }];
    await show();
    await screen.findByText("Private");
    expect(screen.getAllByRole("button", { expanded: true }).map((b) => b.textContent)).toEqual(["KnowledgeRead by dream", "dream", "PrivateNot read by dream", "Apps"]);
    fireEvent.click(screen.getByText("Private"));
    expect(screen.queryByText("Fleet")).toBeNull();
    expect(screen.queryByText("Apps")).toBeNull();
    expect(screen.getByText("gpu fleet")).toBeTruthy();
  });

  it("puts what is dropped on Private back where it was before Knowledge", async () => {
    const moved = () => request.mock.calls.filter(([, init]) => init?.method === "PATCH").map(([path, init]) => [path, init!.body]);
    docs = [
      ...DOCS,
      { id: "d3", title: "Rota", path: "Knowledge/ops/Rota.md", version: 1, updated_at: "2026-12-24T00:00:00Z" },
      { id: "d4", title: "Plan", path: "Knowledge/Plan.md", version: 1, updated_at: "2026-12-24T00:00:00Z" },
    ];
    await show();
    const heading = (await screen.findByText("Private")).closest("div")!;
    fireEvent.dragStart(screen.getByText("Plan").closest("li")!);
    fireEvent.dragOver(heading);
    expect(heading.className).toContain("bg-primary/30");
    fireEvent.dragLeave(heading);
    expect(heading.className).not.toContain("bg-primary/30");
    fireEvent.drop(heading);
    await waitFor(() => expect(moved()).toEqual([["/api/v1/docs/d4", '{"path":"Plan.md"}']]));
    await act(async () => {});
    fireEvent.dragStart(screen.getByText("ops").closest("div")!);
    fireEvent.drop(heading);
    await waitFor(() => expect(moved()[1]).toEqual(["/api/v1/docs/d3", '{"path":"ops/Rota.md"}']));
    await act(async () => {});
    // Private already: to the top.
    fireEvent.dragStart(screen.getByText("Deploys").closest("li")!);
    fireEvent.drop(heading);
    await waitFor(() => expect(moved()[2]).toEqual(["/api/v1/docs/d2", '{"path":"Deploys.md"}']));
    await act(async () => {});
  });

  it("is not there without a dream, when nobody answers, or for documents shared with you", async () => {
    dream = async () => Response.json({ available: false });
    await show("v2");
    expect(screen.queryByText("Knowledge")).toBeNull();
    expect(screen.queryByText("Private")).toBeNull();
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
