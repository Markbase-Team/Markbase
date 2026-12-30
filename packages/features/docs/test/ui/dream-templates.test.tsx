// @vitest-environment jsdom
import "./setup";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { NEW_TEMPLATE } from "@markbase/shared/docs";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The templates a dream fills files in from, inside its window.

const json = vi.fn<(path: string, init?: RequestInit) => Promise<object>>();
const request = vi.fn<(path: string) => Promise<Response>>();
vi.mock("@markbase/shared/api-client", () => ({ api: { json: (path: string, init?: RequestInit) => json(path, init), request: (path: string) => request(path) } }));

const { DreamTemplates } = await import("../../src/ui/dream-templates");
const { OpenDoc } = await import("../../src/ui/open-doc");
const { invalidateDocLists } = await import("../../src/ui/doc-list-fetch");

describe("the templates a dream fills files in from", () => {
  const [onFiles, onOpened, openDoc] = [vi.fn(), vi.fn(), vi.fn()];
  let paths: (string | null)[];
  const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
  const open = async () => {
    render(<OpenDoc.Provider value={openDoc}><DreamTemplates vaultId="v1" onFiles={onFiles} onOpened={onOpened} /></OpenDoc.Provider>);
    await settle();
  };
  const made = () => json.mock.calls.map(([, init]) => JSON.parse(init!.body as string) as { path: string; vault_id: string; title: string; content: string });

  beforeEach(() => {
    paths = ["a.md", null];
    invalidateDocLists();
    for (const f of [onFiles, onOpened, openDoc]) f.mockReset();
    request.mockReset().mockImplementation(async () => Response.json({ docs: paths.map((path) => ({ path })) }));
    json.mockReset().mockImplementation(async (_, init) => (paths.push((JSON.parse(init!.body as string) as { path: string }).path), { doc: { id: "new" } }));
  });

  it("adds a ready-made one as ordinary files, and then names it", async () => {
    await open();
    expect(screen.getByText(/You write the headings/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Decisions/ }));
    await settle();
    await settle();
    expect(made().map((d) => d.path)).toEqual(["dream/Template/Decisions made.md"]);
    expect(made()[0]).toMatchObject({ vault_id: "v1", title: "Decisions made" });
    expect(screen.getByRole("status").textContent).toMatch(/^Added Decisions made\. The next dream fills it in\./);
    expect(screen.getByText("Decisions made")).toBeTruthy();
    expect(onFiles).toHaveBeenCalledTimes(1);
    // It is not offered twice.
    expect(screen.queryByRole("button", { name: /Decisions/ })).toBeNull();
  });

  it("makes a new one to write in, and opens it", async () => {
    paths = ["dream/Template/Weekly.md"];
    await open();
    const type = async (name: string) => {
      fireEvent.change(screen.getByLabelText("Name of the new template"), { target: { value: name } });
      fireEvent.click(screen.getByRole("button", { name: "Create" }));
      await settle();
    };
    fireEvent.click(screen.getByRole("button", { name: "New template" }));
    await type("weekly");
    expect(screen.getByText("There is a template with this name already.")).toBeTruthy();
    expect(json).not.toHaveBeenCalled();
    json.mockRejectedValueOnce(new Error("Your account is full."));
    await type("Posts");
    expect(screen.getByText("Your account is full.")).toBeTruthy();
    expect(onOpened).not.toHaveBeenCalled();
    await type("Posts: X/Reddit ");
    expect(made().at(-1)).toEqual({ title: "Posts: X/Reddit", content: NEW_TEMPLATE, vault_id: "v1", path: "dream/Template/Posts- X-Reddit.md" });
    expect(openDoc).toHaveBeenCalledWith("new", "Posts: X/Reddit");
    expect(onOpened).toHaveBeenCalledTimes(1);
  });

  it("writes one from a description, and makes no file when that fails", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "New template" }));
    fireEvent.change(screen.getByLabelText("Name of the new template"), { target: { value: "Customers" } });
    fireEvent.change(screen.getByLabelText("What it should keep"), { target: { value: "Who we talked to." } });
    const create = async () => (fireEvent.click(screen.getByRole("button", { name: "Create" })), await settle(), await settle());
    json.mockRejectedValueOnce(new Error("You used today's drafts."));
    await create();
    expect(screen.getByText("You used today's drafts.")).toBeTruthy();
    expect([json.mock.calls.length, openDoc.mock.calls.length]).toEqual([1, 0]);
    json.mockResolvedValueOnce({ content: "## Who" });
    await create();
    expect(json.mock.calls[1]![0]).toBe("/api/v1/vaults/v1/template-drafts");
    expect(JSON.parse(json.mock.calls[1]![1]!.body as string)).toEqual({ name: "Customers", words: "Who we talked to." });
    expect(made().at(-1)).toMatchObject({ title: "Customers", content: "## Who" });
    expect(openDoc).toHaveBeenCalledWith("new", "Customers");
  });

  it("says what went wrong", async () => {
    json.mockRejectedValueOnce(new Error("Your account is full."));
    await open();
    fireEvent.click(screen.getByRole("button", { name: /Decisions/ }));
    await settle();
    await settle();
    expect(made()[0].path).toBe("dream/Template/Decisions made.md");
    expect(screen.getByText("Your account is full.")).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("offers nothing while it does not know what is there", async () => {
    request.mockRejectedValue(new Error("offline"));
    await open();
    expect(screen.queryByTestId("dream-templates")).toBeNull();
  });
});
