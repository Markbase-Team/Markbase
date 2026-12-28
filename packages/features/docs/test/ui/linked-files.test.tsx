// @vitest-environment jsdom
import "./setup";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { PromptProvider } from "@markbase/ui/prompt-dialog";
import type { LinkedDoc, LinkedDocs } from "@markbase/shared/docs/doc-links";
import { Doc } from "yjs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DocMeta } from "../../src/ui/vault-tree";
import { fakeNavigation, withNavigation } from "./fakes";

// The sidebar's list in a vault of many files: folders shut but for the open
// document's, that document kept in sight, and its linked files under it.

const doc = (id: string, path: string): DocMeta => ({ id, title: path.slice(path.lastIndexOf("/") + 1, -3), path, version: 1, updated_at: "2026-12-24T00:00:00Z" });
const FEW = [doc("plan", "Work/Plan.md"), doc("n15", "Work/Dec 15.md"), doc("n8", "Work/Dec 8.md"), doc("deep", "Work/Old/Deep.md"), doc("home", "Home/Rent.md"), doc("top", "Top.md")];
const MANY = [...FEW, ...Array.from({ length: 40 }, (_, i) => doc(`x${i}`, `Extra/Extra ${i}.md`))];
let docs: DocMeta[] = MANY;

const linkedDoc = (i: number, over: Partial<LinkedDoc> = {}): LinkedDoc => ({ id: `l${i}`, title: `Linked ${i}`, path: `Far/Linked ${i}.md`, updated_at: "", to: true, from: false, ...over });
let linked: LinkedDoc[] = [];
const page = (docs: LinkedDoc[], query: URLSearchParams): LinkedDocs => {
  const side = query.get("side") as "to" | "from" | null;
  const found = docs.filter((d) => (!side || d[side]) && d.title.includes(query.get("search") ?? ""));
  const skip = Number(query.get("skip") ?? 0);
  return { total: docs.length, to: docs.filter((d) => d.to).length, from: docs.filter((d) => d.from).length, found: found.length, docs: found.slice(skip, skip + Number(query.get("most"))) };
};
type Asset = { path: string; sha256: string; content_type: string | null; url: string | null };
let assets: Asset[] = [];
let linksFail = false;
const requested: string[] = [];
const asset = (path: string, content_type: string | null, url: string | null = `https://files/${path}`): Asset => ({ path, sha256: path, content_type, url });
const queryOf = (path: string) => new URL(path, "http://x").searchParams;
const json = vi.fn(async (path: string): Promise<unknown> => page(linked, queryOf(path)));
vi.mock("@markbase/shared/api-client", () => ({
  api: {
    request: async (path: string) => (requested.push(path), linksFail) && path.includes("/linked") ? new Response(null, { status: 500 }) : Response.json(path.includes("/assets?doc=") ? { assets } : path.includes("/linked") ? page(linked, queryOf(path)) : path.endsWith("/runs") ? { available: false } : { docs }),
    json: (path: string) => (path.includes("/linked") ? json(path) : Promise.resolve({ vaults: [] })),
  },
}));

// The document the editor opens, which the section waits for.
let opened: Promise<unknown> = Promise.resolve({ doc: new Doc() });
vi.mock("../../src/ui/doc-crdt-pool", () => ({ setDocCrdtAccess: () => {}, docCrdtPool: () => ({ join: () => opened, release: () => {} }) }));

const { VaultTree } = await import("../../src/ui/vault-tree");
const { useDocMedia } = await import("../../src/ui/doc-media");
const { setActiveDoc } = await import("../../src/ui/active-doc");
const { invalidateCache } = await import("@markbase/ui/app-cache");

const onOpenDoc = vi.fn();
const scrolled = vi.fn();
const show = async () => {
  render(withNavigation(fakeNavigation(), <PromptProvider><VaultTree vaultId="v1" variant="sidebar" onOpenDoc={onOpenDoc} /></PromptProvider>));
  await screen.findByText("Top");
  await act(async () => {});
};
const openDoc = (id: string | null) => act(async () => setActiveDoc(id));
const rowOf = (name: string) => screen.getByText(name).closest("li")!;

beforeEach(async () => {
  cleanup();
  invalidateCache();
  localStorage.clear();
  docs = MANY;
  linked = [];
  assets = [];
  linksFail = false;
  opened = Promise.resolve({ doc: new Doc() });
  requested.length = 0;
  json.mockClear();
  onOpenDoc.mockClear();
  scrolled.mockClear();
  Element.prototype.scrollIntoView = scrolled;
  setActiveDoc(null);
});

describe("a long list", () => {
  it("starts with its folders shut, each with how many files it holds", async () => {
    await show();
    expect(screen.queryByText("Plan")).toBeNull();
    expect(screen.getByText("Work").closest("div")!.textContent).toBe("Work4");
    expect(screen.getByText("Extra").closest("div")!.textContent).toBe("Extra40");
  });

  it("starts open when it is short, by name with numbers in order", async () => {
    docs = FEW;
    await show();
    expect(screen.getAllByText(/^(Dec|Plan)/).map((el) => el.textContent)).toEqual(["Dec 8", "Dec 15", "Plan"]);
  });

  it("opens the folders of the open document, and shuts them again after it", async () => {
    await show();
    await openDoc("deep");
    expect(screen.getByText("Deep")).toBeTruthy();
    await openDoc("home");
    expect(screen.getByText("Rent")).toBeTruthy();
    expect(screen.queryByText("Deep")).toBeNull();
    // A document of another vault opens nothing here.
    await openDoc("elsewhere");
  });

  it("keeps what a person opened or shut, over what the document opened", async () => {
    await show();
    await openDoc("plan");
    fireEvent.click(screen.getByText("Home"));
    fireEvent.click(screen.getByText("Work"));
    expect(screen.queryByText("Plan")).toBeNull();
    expect(screen.getByText("Rent")).toBeTruthy();
    cleanup();
    setActiveDoc(null);
    await show();
    expect([screen.queryByText("Plan"), screen.queryByText("Rent") !== null]).toEqual([null, true]);
    fireEvent.click(screen.getByLabelText("Collapse all folders"));
    expect(screen.queryByText("Rent")).toBeNull();
    fireEvent.click(screen.getByLabelText("Expand all folders"));
    expect(screen.getByText("Deep")).toBeTruthy();
  });

  it("ignores a stored arrangement that is not one", async () => {
    localStorage.setItem("mb:collapsedFolders:v1", '{"Work":true}');
    await show();
    expect(screen.queryByText("Plan")).toBeNull();
    cleanup();
    localStorage.setItem("mb:collapsedFolders:v1", '["Home",7]');
    await show();
    expect([screen.queryByText("Rent"), screen.queryByText("Plan") !== null]).toEqual([null, true]);
  });

  it("shows another vault as that one was arranged", async () => {
    docs = FEW;
    localStorage.setItem("mb:collapsedFolders:v2", '["Work"]');
    const tree = (vaultId: string) => withNavigation(fakeNavigation(), <PromptProvider><VaultTree vaultId={vaultId} variant="sidebar" onOpenDoc={onOpenDoc} /></PromptProvider>);
    const { rerender } = render(tree("v1"));
    await screen.findByText("Plan");
    rerender(tree("v2"));
    await act(async () => {});
    expect(screen.queryByText("Plan")).toBeNull();
  });

  it("names a document that has no title", async () => {
    docs = [...FEW, { ...doc("blank", "Blank.md"), title: "" }];
    await show();
    expect(screen.getByText("Untitled")).toBeTruthy();
  });

  it("scrolls to a document opened out of sight, and stays put for one in sight", async () => {
    await show();
    const at = (top: number) => ({ top, bottom: top + 32 }) as DOMRect;
    const rect = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      return this.hasAttribute("data-doc-list") ? ({ top: 0, bottom: 500 } as DOMRect) : at(this.getAttribute("data-doc-row") === "home" ? 900 : 100);
    });
    await openDoc("plan");
    expect(scrolled).not.toHaveBeenCalled();
    await openDoc("home");
    expect(scrolled).toHaveBeenCalledWith({ block: "center" });
    // A browser without scrollIntoView stays where it is.
    Reflect.deleteProperty(Element.prototype, "scrollIntoView");
    await openDoc("plan");
    await openDoc("home");
    rect.mockRestore();
  });

  it("indents a file as far as the folders beside it, and past the folder it is in", async () => {
    docs = FEW;
    await show();
    const start = (el: HTMLElement) => parseInt(el.style.marginLeft) + parseInt(el.querySelector("button")!.style.paddingLeft);
    const folder = (name: string) => start(screen.getByText(name).closest("div")!);
    expect([start(rowOf("Top")), folder("Work"), start(rowOf("Plan")), folder("Old"), start(rowOf("Deep"))]).toEqual([10, 10, 30, 30, 50]);
  });
});

describe("the open document's linked files", () => {
  const section = () => screen.findByTestId("linked-files");

  it("are listed under it, all of them up to six, and open like any file", async () => {
    linked = [linkedDoc(1, { from: true }), linkedDoc(2), linkedDoc(3, { to: false, from: true, title: "", path: null }), linkedDoc(4), linkedDoc(5), linkedDoc(6)];
    await show();
    await openDoc("plan");
    const list = within(await section());
    expect(list.getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Linked both waysLinked 1", "This file links to itLinked 2", "It links to this fileUntitled", ...[4, 5, 6].map((i) => `This file links to itLinked ${i}`)]);
    expect(list.queryByText(/^See all/)).toBeNull();
    fireEvent.click(list.getByText("Linked 2"));
    expect(onOpenDoc).toHaveBeenCalledWith("l2", "Linked 2", "current");
  });

  const asked = () => requested.filter((path) => /linked|assets/.test(path));

  it("are asked for once the document is open, so it does not wait for them", async () => {
    linked = [linkedDoc(1)];
    let isOpen: (entry: unknown) => void = () => {};
    opened = new Promise((r) => (isOpen = r));
    await show();
    await openDoc("plan");
    expect(asked()).toEqual([]);
    await act(async () => isOpen({ doc: new Doc() }));
    await section();
    expect(asked()).toHaveLength(2);
  });

  it("are asked for even when the document cannot be opened", async () => {
    linked = [linkedDoc(1)];
    opened = Promise.reject(new Error("offline"));
    opened.catch(() => {});
    await show();
    await openDoc("plan");
    await section();
  });

  it("are there at once when the document is opened again, and then brought up to date", async () => {
    linked = [linkedDoc(1)];
    await show();
    await openDoc("plan");
    await section();
    await openDoc("home");
    linked = [linkedDoc(2)];
    let isOpen: (entry: unknown) => void = () => {};
    opened = new Promise((r) => (isOpen = r));
    await openDoc("plan");
    expect(screen.getByText("Linked 1")).toBeTruthy();
    await act(async () => isOpen({ doc: new Doc() }));
    expect(await screen.findByText("Linked 2")).toBeTruthy();
    expect(screen.queryByText("Linked 1")).toBeNull();
  });

  it("are not shown from a visit so long ago that their pictures' addresses have run out", async () => {
    assets = [asset("assets/plan.png", "image/png")];
    await show();
    await openDoc("plan");
    await section();
    await openDoc("home");
    const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 31 * 60_000);
    opened = new Promise(() => {});
    await openDoc("plan");
    expect(screen.queryByTestId("linked-files")).toBeNull();
    now.mockRestore();
  });

  it("are not there when it has none", async () => {
    await show();
    await openDoc("plan");
    expect(screen.queryByTestId("linked-files")).toBeNull();
  });

  it("fold away, and stay that way on this device", async () => {
    linked = [linkedDoc(1)];
    await show();
    await openDoc("plan");
    fireEvent.click(within(await section()).getByText("Linked files"));
    expect(screen.queryByText("Linked 1")).toBeNull();
    await openDoc("home");
    const heading = within(await section()).getByText("Linked files");
    expect(screen.queryByText("Linked 1")).toBeNull();
    fireEvent.click(heading);
    expect(screen.getByText("Linked 1")).toBeTruthy();
  });

  const openAll = async () => {
    await show();
    await openDoc("plan");
    fireEvent.click(within(await section()).getByText(/^See all/));
    const dialog = await screen.findByTestId("linked-dialog");
    await waitFor(() => expect(within(dialog).queryByLabelText("Loading")?.previousSibling ?? null).toBeNull());
    return within(dialog);
  };
  const scrollDown = (list: HTMLElement, scrollTop: number) => {
    Object.defineProperties(list, { scrollHeight: { value: 2000, configurable: true }, clientHeight: { value: 400, configurable: true } });
    list.scrollTop = scrollTop;
    fireEvent.scroll(list);
  };

  it("stop at five in the list, and a window has the rest, fetched as it is scrolled", async () => {
    linked = Array.from({ length: 1000 }, (_, i) => linkedDoc(i));
    const dialog = await openAll();
    expect(within(screen.getByTestId("linked-files")).getAllByText(/^Linked \d/)).toHaveLength(5);
    await waitFor(() => expect(dialog.getAllByText(/^Linked \d/)).toHaveLength(50));
    scrollDown(dialog.getByRole("list"), 10);
    expect(json).toHaveBeenCalledTimes(1);
    scrollDown(dialog.getByRole("list"), 1500);
    scrollDown(dialog.getByRole("list"), 1500);
    await waitFor(() => expect(dialog.getAllByText(/^Linked \d/)).toHaveLength(100));
    expect(json).toHaveBeenCalledTimes(2);
    fireEvent.click(dialog.getByText("Linked 60"));
    expect(onOpenDoc).toHaveBeenCalledWith("l60", "Linked 60", "current");
    await waitFor(() => expect(screen.queryByTestId("linked-dialog")).toBeNull());
  });

  it("can be searched, and split by which way the link goes", async () => {
    linked = [...Array.from({ length: 7 }, (_, i) => linkedDoc(i)), linkedDoc(8, { to: false, from: true, title: "", path: null })];
    const dialog = await openAll();
    await waitFor(() => expect(dialog.getAllByRole("listitem")).toHaveLength(7));
    fireEvent.click(dialog.getByText(/^Linked from/));
    await dialog.findByText("Untitled");
    expect(dialog.getAllByRole("listitem")).toHaveLength(1);
    fireEvent.change(dialog.getByLabelText("Search linked files"), { target: { value: "zzz" } });
    await dialog.findByText("No linked file has that in its name.");
    fireEvent.keyDown(dialog.getByLabelText("Search linked files"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("linked-dialog")).toBeNull());
  });

  it("start on the side that has some, and say when the other has none", async () => {
    docs = MANY.map((d) => (d.id === "plan" ? { ...d, title: "" } : d));
    linked = Array.from({ length: 7 }, (_, i) => linkedDoc(i, { to: false, from: true, title: i ? `Linked ${i}` : "" }));
    const dialog = await openAll();
    await dialog.findByText("Linked 1");
    fireEvent.click(dialog.getByText(/^Links to/));
    await dialog.findByText("None.");
  });

  it("say when they cannot be loaded, and try again from where they stopped", async () => {
    linked = Array.from({ length: 60 }, (_, i) => linkedDoc(i));
    json.mockRejectedValueOnce(new Error("offline"));
    const dialog = await openAll();
    fireEvent.click(await dialog.findByText("Try again"));
    await dialog.findByText("Linked 49");
    json.mockRejectedValueOnce(new Error("offline"));
    scrollDown(dialog.getByRole("list"), 1500);
    fireEvent.click(await dialog.findByText("Try again"));
    await dialog.findByText("Linked 59");
  });

  it("drop an answer that a later question overtook", async () => {
    linked = Array.from({ length: 7 }, (_, i) => linkedDoc(i, { from: i === 0 }));
    let [late, lateFail] = [(_: unknown) => {}, (_: Error) => {}];
    json.mockImplementationOnce(() => new Promise((r) => (late = r)));
    const dialog = await openAll();
    await waitFor(() => expect(json).toHaveBeenCalledTimes(1));
    json.mockImplementationOnce(() => new Promise((_, no) => (lateFail = no)));
    fireEvent.click(dialog.getByText(/^Linked from/));
    await waitFor(() => expect(json).toHaveBeenCalledTimes(2));
    fireEvent.click(dialog.getByText(/^Links to/));
    await dialog.findByText("Linked 6");
    await act(async () => {
      late({ total: 1, to: 1, from: 0, found: 1, docs: [linkedDoc(99)] });
      lateFail(new Error("offline"));
    });
    expect([dialog.queryByText("Linked 99"), dialog.queryByText("Try again")]).toEqual([null, null]);
  });
});

describe("the media in the open file", () => {
  const row = (name: string) => screen.getByText(name).closest("button, a")!;

  it("is listed after its links, and alone when it has none", async () => {
    assets = [asset("assets/plan.png", "image/png"), asset("assets/clip.mov", null), asset("assets/deck.pdf", "application/pdf"), asset("assets/lost.png", "image/png", null)];
    await show();
    await openDoc("plan");
    expect(within(screen.getByTestId("linked-files")).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["plan.png", "clip.mov", "deck.pdf"]);
    expect(row("plan.png").querySelector("svg")).toBeTruthy();
    expect(row("deck.pdf").getAttribute("href")).toBe("https://files/assets/deck.pdf");
  });

  it("keeps two places beside many links, and more beside few", async () => {
    assets = Array.from({ length: 4 }, (_, i) => asset(`assets/p${i}.png`, "image/png"));
    linked = Array.from({ length: 9 }, (_, i) => linkedDoc(i));
    await show();
    await openDoc("plan");
    const names = () => within(screen.getByTestId("linked-files")).getAllByRole("listitem").map((li) => li.textContent?.replace(/^(?:This|It|Linked b).*?(?=Linked \d)/, ""));
    expect(names()).toEqual(["Linked 0", "Linked 1", "Linked 2", "p0.png", "p1.png", "See all 13"]);
    linked = [];
    assets = Array.from({ length: 8 }, (_, i) => asset(`assets/p${i}.png`, "image/png"));
    await openDoc("home");
    expect(names()).toEqual(["p0.png", "p1.png", "p2.png", "p3.png", "p4.png", "See all 8"]);
  });

  it("opens large, and asks for a new address once when the one it has fails", async () => {
    assets = [asset("assets/plan.png", "image/png"), asset("assets/clip.mov", null)];
    await show();
    await openDoc("plan");
    fireEvent.click(row("plan.png"));
    const large = () => screen.getByAltText("plan.png");
    assets = [asset("assets/plan.png", "image/png", "https://files/new")];
    await act(async () => void fireEvent.error(large()));
    expect(large().getAttribute("src")).toBe("https://files/new");
    assets = [asset("assets/plan.png", "image/png", "https://files/newer")];
    await act(async () => void fireEvent.error(large()));
    expect(large().getAttribute("src")).toBe("https://files/new");
    fireEvent.click(screen.getByText("Close"));
    expect(screen.queryByTestId("media-preview")).toBeNull();
  });

  it("is listed even when the links cannot be loaded", async () => {
    linksFail = true;
    assets = Array.from({ length: 7 }, (_, i) => asset(`assets/p${i}.png`, "image/png"));
    await show();
    await openDoc("plan");
    fireEvent.click(screen.getByText("See all 7"));
    expect(within(screen.getByTestId("linked-dialog")).getByText("p6.png")).toBeTruthy();
  });

  it("plays a video with the document's own player", async () => {
    assets = [asset("assets/clip.mov", null)];
    await show();
    await openDoc("plan");
    fireEvent.click(row("clip.mov"));
    const video = screen.getByTestId("media-preview").querySelector("video")!;
    expect([video.getAttribute("src"), video.controls, video.preload]).toEqual(["https://files/assets/clip.mov", true, "metadata"]);
  });

  it("keeps a picture's address when it is asked again, so an open one does not start over", async () => {
    assets = [asset("assets/plan.png", "image/png", "https://files/one")];
    const { result, rerender } = renderHook(({ id }) => useDocMedia(id), { initialProps: { id: "plan" } });
    await waitFor(() => expect(result.current.media[0]?.url).toBe("https://files/one"));
    assets = [asset("assets/plan.png", "image/png", "https://files/two")];
    rerender({ id: "home" });
    await waitFor(() => expect(result.current.media).toHaveLength(1));
    expect(result.current.media[0].url).toBe("https://files/one");
    const later = Date.now() + 31 * 60_000;
    const now = vi.spyOn(Date, "now").mockReturnValue(later);
    rerender({ id: "plan" });
    await waitFor(() => expect(result.current.media[0]?.url).toBe("https://files/two"));
    now.mockRestore();
  });

  it("has a list of its own in the window, searched by name", async () => {
    assets = Array.from({ length: 8 }, (_, i) => asset(`assets/p${i}.png`, "image/png"));
    await show();
    await openDoc("plan");
    fireEvent.click(screen.getByText("See all 8"));
    const dialog = within(screen.getByTestId("linked-dialog"));
    expect(dialog.getByText("Media").closest("button")!.getAttribute("aria-pressed")).toBe("true");
    expect(dialog.getAllByRole("listitem")).toHaveLength(8);
    // Nothing is loaded for a list of pictures, here or in the sidebar.
    expect(document.querySelector("img, video")).toBeNull();
    expect(json).not.toHaveBeenCalled();
    fireEvent.change(dialog.getByLabelText("Search linked files"), { target: { value: "zzz" } });
    expect(dialog.getByText("No media has that in its name.")).toBeTruthy();
    fireEvent.change(dialog.getByLabelText("Search linked files"), { target: { value: "P7" } });
    fireEvent.click(dialog.getByText("p7.png"));
    expect(screen.queryByTestId("linked-dialog")).toBeNull();
    expect(screen.getByAltText("p7.png")).toBeTruthy();
  });
});
