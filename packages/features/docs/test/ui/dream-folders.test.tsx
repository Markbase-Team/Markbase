// @vitest-environment jsdom
import "./setup";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { VaultKind } from "@markbase/shared/docs";

// The folders a dream fills in, inside its window.

const json = vi.fn<(path: string, init?: RequestInit) => Promise<object>>();
const request = vi.fn<(path: string) => Promise<Response>>();
vi.mock("@markbase/shared/api-client", () => ({ api: { json: (path: string, init?: RequestInit) => json(path, init), request: (path: string) => request(path) } }));

const { DreamFolders } = await import("../../src/ui/dream-folders");
const { invalidateDocLists } = await import("../../src/ui/doc-list-fetch");

describe("the folders a dream fills in", () => {
  const onFiles = vi.fn();
  let paths: (string | null)[];
  const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
  const open = async (kind: VaultKind = "personal") => {
    render(<DreamFolders vaultId="v1" kind={kind} onFiles={onFiles} />);
    await settle();
  };
  const made = () => json.mock.calls.map(([, init]) => JSON.parse(init!.body as string) as { path: string; vault_id: string; title: string; content: string });

  beforeEach(() => {
    paths = ["a.md", null];
    invalidateDocLists();
    onFiles.mockReset();
    request.mockReset().mockImplementation(async () => Response.json({ docs: paths.map((path) => ({ path })) }));
    json.mockReset().mockImplementation(async (_, init) => (paths.push((JSON.parse(init!.body as string) as { path: string }).path), {}));
  });

  it("adds a ready-made one as ordinary files, and then names it", async () => {
    await open();
    expect(screen.getByText(/You write the headings/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    fireEvent.click(screen.getByRole("button", { name: /Internal wiki/ }));
    await settle();
    await settle();
    expect(made().map((d) => d.path)).toEqual(["Internal wiki/_template/Overview.md", "Internal wiki/_template/Decisions.md", "Internal wiki/_template/How we work.md"]);
    expect(made()[0]).toMatchObject({ vault_id: "v1", title: "Overview" });
    expect(screen.getByRole("status").textContent).toMatch(/^Added Internal wiki\. The next dream fills it in\./);
    expect(screen.getByText("Internal wiki")).toBeTruthy();
    expect(onFiles).toHaveBeenCalledTimes(1);
    // It is not offered twice.
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(screen.queryByRole("button", { name: /Internal wiki/ })).toBeNull();
  });

  it("puts it where a team can see it, and says what went wrong", async () => {
    json.mockImplementationOnce(async (_, init) => (paths.push((JSON.parse(init!.body as string) as { path: string }).path), {})).mockRejectedValueOnce(new Error("Your account is full."));
    await open("team");
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    fireEvent.click(screen.getByRole("button", { name: /External docs/ }));
    await settle();
    await settle();
    expect(made()[0].path).toBe("Knowledge/External docs/_template/Getting started.md");
    expect(screen.getByText("Your account is full.")).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("offers nothing while it does not know what is there", async () => {
    request.mockRejectedValue(new Error("offline"));
    await open();
    expect(screen.queryByTestId("dream-folders")).toBeNull();
  });
});
