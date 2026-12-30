// @vitest-environment jsdom
import "./setup";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { PromptProvider } from "@markbase/ui/prompt-dialog";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DocMeta } from "../../src/ui/vault-tree";
import { fakeNavigation, withNavigation } from "./fakes";

// The tree of a vault with a dream: three sections, Dream, Knowledge and
// Private, always there, and none of them a folder to rename, move or delete.
// A vault without a dream has none of them.

const DOCS: DocMeta[] = [
  { id: "d1", title: "Fleet", path: "Fleet.md", version: 1, updated_at: "2026-12-24T00:00:00Z" },
  { id: "d2", title: "Deploys", path: "Apps/Deploys.md", version: 1, updated_at: "2026-12-24T00:00:00Z" },
];
let docs = DOCS;
let dream: (() => Promise<Response>) | null = null;
const request = vi.fn(async (path: string, _init?: RequestInit): Promise<Response> => {
  if (path.endsWith("/runs")) return dream!();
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

const sections = () => screen.getAllByTestId(/^section-/).map((b) => b.textContent);
const patches = () => request.mock.calls.filter(([, init]) => init?.method === "PATCH").map(([path, init]) => [path, init!.body]);

describe("the sections of the tree", () => {
  it("are all there while empty, are not folders, and take a document dropped on them", async () => {
    await show();
    await screen.findByText("Nothing written yet");
    expect(sections()).toEqual(["Dream", "Knowledge", "Private"]);
    // Who writes there: the dream, or people.
    expect(screen.getAllByTestId(/^section-/).map((b) => b.querySelector("svg")!.classList.contains("lucide-bot"))).toEqual([true, false, false]);
    // Renamed, moved or deleted, a section would stop being what it is.
    expect(screen.getAllByLabelText(/^(Rename|Delete) folder/).map((b) => b.getAttribute("aria-label"))).toEqual(["Rename folder Apps", "Delete folder Apps"]);
    for (const heading of screen.getAllByTestId(/^section-/)) expect(heading.closest("[draggable=true]")).toBeNull();

    // The rows stay the same elements through a drag, or the browser drops on nothing.
    const [row, folder] = [screen.getByText("Fleet").closest("li")!, screen.getByText("Private").closest("li")!];
    fireEvent.dragStart(row);
    fireEvent.dragOver(folder);
    expect([row.isConnected, folder.isConnected]).toEqual([true, true]);
    fireEvent.drop(folder);
    await waitFor(() => expect(request).toHaveBeenCalledWith("/api/v1/docs/d1", expect.objectContaining({ method: "PATCH", body: '{"path":"Private/Fleet.md"}' })));
    await act(async () => {});
  });

  it("are there in an empty vault, with Private shut until it is opened or has a file", async () => {
    docs = [];
    render(withNavigation(fakeNavigation(), <PromptProvider><VaultTree vaultId="v1" variant="sidebar" onOpenDoc={() => {}} /></PromptProvider>));
    await screen.findByText("New files go here");
    const hint = "Drop files here to keep them from dream";
    expect(screen.queryByText(hint)).toBeNull();
    fireEvent.click(screen.getByText("Private"));
    expect(screen.getByText(hint)).toBeTruthy();
    fireEvent.click(screen.getByText("Private"));
    expect(screen.queryByText(hint)).toBeNull();
    expect(sections()).toEqual(["Dream", "Knowledge", "Private"]);
  });

  it("fold away one by one, and collapsing the folders leaves them as they are", async () => {
    docs = [...DOCS, { id: "d3", title: "gpu fleet", path: "dream/gpu-fleet.md", version: 1, updated_at: "2026-12-24T00:00:00Z" }];
    await show();
    fireEvent.click(await screen.findByText("Dream"));
    expect(screen.queryByText("gpu fleet")).toBeNull();
    fireEvent.click(screen.getByLabelText("Collapse all folders"));
    expect(screen.queryByText("Deploys")).toBeNull();
    expect(screen.getByText("Fleet")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Expand all folders"));
    expect(screen.getByText("Deploys")).toBeTruthy();
    expect(screen.queryByText("gpu fleet")).toBeNull();
    fireEvent.click(screen.getByText("Dream"));
    expect(screen.getByText("gpu fleet")).toBeTruthy();
    fireEvent.click(screen.getByText("Knowledge"));
    expect(screen.queryByText("Fleet")).toBeNull();
    expect(screen.queryByText("Apps")).toBeNull();
  });

  it("show the page to start at before the dream's others", async () => {
    docs = [...DOCS, ...["api", "__index__", "zebra"].map((name) => ({ id: name, title: name, path: `dream/${name}.md`, version: 1, updated_at: "2026-12-24T00:00:00Z" }))];
    await show();
    const at = (name: string) => screen.getByText(name).closest("li")!;
    const follows = (a: string, b: string) => Boolean(at(a).compareDocumentPosition(at(b)) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect([follows("__index__", "api"), follows("api", "zebra")]).toEqual([true, true]);
  });

  it("keep Dream for what the dream wrote: only its own files move about in it", async () => {
    docs = [
      ...DOCS,
      { id: "d3", title: "gpu fleet", path: "dream/ops/gpu-fleet.md", version: 1, updated_at: "2026-12-24T00:00:00Z" },
    ];
    await show();
    const dreamSection = (await screen.findByText("Dream")).closest("li")!;
    const ops = screen.getByText("ops").closest("div")!;
    fireEvent.dragStart(screen.getByText("Fleet").closest("li")!);
    // Not prevented: the browser shows that it cannot be dropped.
    expect(fireEvent.dragOver(dreamSection)).toBe(true);
    expect(fireEvent.dragOver(ops)).toBe(true);
    fireEvent.drop(dreamSection);
    fireEvent.dragStart(screen.getByText("Fleet").closest("li")!);
    fireEvent.drop(ops);
    expect(patches()).toEqual([]);

    fireEvent.dragStart(screen.getByText("gpu fleet").closest("li")!);
    expect(fireEvent.dragOver(dreamSection)).toBe(false);
    fireEvent.drop(dreamSection);
    await waitFor(() => expect(patches()).toEqual([["/api/v1/docs/d3", '{"path":"dream/gpu-fleet.md"}']]));
    await act(async () => {});
  });

  it("take a person's file among the dream's templates, and show those as a person's", async () => {
    docs = [...DOCS, { id: "d3", title: "Decisions made", path: "dream/Template/Decisions made.md", version: 1, updated_at: "2026-12-24T00:00:00Z" }];
    await show();
    const row = (await screen.findByText("Decisions made")).closest("li")!;
    expect(within(row).queryByTestId("dream-logo")).toBeNull();
    fireEvent.dragStart(screen.getByText("Fleet").closest("li")!);
    fireEvent.drop(screen.getByText("Template").closest("div")!);
    await waitFor(() => expect(patches()).toEqual([["/api/v1/docs/d1", '{"path":"dream/Template/Fleet.md"}']]));
    await act(async () => {});
  });

  it("take a drop anywhere in them, and below them all is Knowledge", async () => {
    docs = [
      ...DOCS,
      { id: "d3", title: "Diary", path: "Private/Diary.md", version: 1, updated_at: "2026-12-24T00:00:00Z" },
      { id: "d4", title: "Rota", path: "private/ops/Rota.md", version: 1, updated_at: "2026-12-24T00:00:00Z" },
    ];
    await show();
    const list = (await screen.findByText("Knowledge")).closest("ul")!;
    // A file is private from the start of being there, however the folder is spelled.
    const heading = screen.getByText("Private").closest("li")!;
    expect(["Diary", "ops", "Rota"].every((name) => heading.contains(screen.getByText(name)))).toBe(true);
    expect(sections()).toEqual(["Dream", "Knowledge", "Private"]);
    fireEvent.dragStart(screen.getByText("Deploys").closest("li")!);
    fireEvent.drop(screen.getByText("Diary").closest("li")!);
    await waitFor(() => expect(patches()).toEqual([["/api/v1/docs/d2", '{"path":"Private/Apps/Deploys.md"}']]));
    await act(async () => {});
    fireEvent.dragStart(screen.getByText("Rota").closest("li")!);
    fireEvent.drop(list);
    await waitFor(() => expect(patches()[1]).toEqual(["/api/v1/docs/d4", '{"path":"ops/Rota.md"}']));
    await act(async () => {});
  });

  it("put what is dropped on Knowledge back where it was before Private", async () => {
    docs = [
      ...DOCS,
      { id: "d3", title: "Rota", path: "Private/ops/Rota.md", version: 1, updated_at: "2026-12-24T00:00:00Z" },
      { id: "d4", title: "Plan", path: "Private/Plan.md", version: 1, updated_at: "2026-12-24T00:00:00Z" },
    ];
    await show();
    const heading = (await screen.findByText("Knowledge")).closest("li")!;
    fireEvent.dragStart(screen.getByText("Plan").closest("li")!);
    fireEvent.dragOver(heading);
    expect(heading.className).toContain("bg-primary/10");
    fireEvent.dragLeave(heading);
    expect(heading.className).not.toContain("bg-primary/10");
    fireEvent.drop(heading);
    await waitFor(() => expect(patches()).toEqual([["/api/v1/docs/d4", '{"path":"Plan.md"}']]));
    await act(async () => {});
    fireEvent.dragStart(screen.getByText("ops").closest("div")!);
    fireEvent.drop(heading);
    await waitFor(() => expect(patches()[1]).toEqual(["/api/v1/docs/d3", '{"path":"ops/Rota.md"}']));
    await act(async () => {});
    // There already: to the top.
    fireEvent.dragStart(screen.getByText("Deploys").closest("li")!);
    fireEvent.drop(heading);
    await waitFor(() => expect(patches()[2]).toEqual(["/api/v1/docs/d2", '{"path":"Deploys.md"}']));
    await act(async () => {});
  });

  it("are not there without a dream, when nobody answers, or for documents shared with you", async () => {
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
    expect(request.mock.calls.some(([path]) => path.endsWith("/runs"))).toBe(false);
  });
});

describe("the dream's logo", () => {
  it("is on the files the dream wrote, and on no other", async () => {
    docs = [...DOCS, { id: "d3", title: "gpu fleet", path: "dream/gpu-fleet.md", version: 1, updated_at: "2026-12-24T00:00:00Z" }];
    await show();
    const row = (await screen.findByText("gpu fleet")).closest("li")!;
    expect(screen.getAllByTestId("dream-logo").map((logo) => logo.closest("li"))).toEqual([row]);
  });
});
