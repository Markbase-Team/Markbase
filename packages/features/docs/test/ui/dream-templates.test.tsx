// @vitest-environment jsdom
import "./setup";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The templates a dream fills files in from, inside its window.

const json = vi.fn<(path: string, init?: RequestInit) => Promise<object>>();
const request = vi.fn<(path: string) => Promise<Response>>();
vi.mock("@markbase/shared/api-client", () => ({ api: { json: (path: string, init?: RequestInit) => json(path, init), request: (path: string) => request(path) } }));

const { DreamTemplates } = await import("../../src/ui/dream-templates");
const { invalidateDocLists } = await import("../../src/ui/doc-list-fetch");

describe("the templates a dream fills files in from", () => {
  const onFiles = vi.fn();
  let paths: (string | null)[];
  const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
  const open = async () => {
    render(<DreamTemplates vaultId="v1" onFiles={onFiles} />);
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
    fireEvent.click(screen.getByRole("button", { name: /Decisions/ }));
    await settle();
    await settle();
    expect(made().map((d) => d.path)).toEqual(["dream/Template/Decisions made.md"]);
    expect(made()[0]).toMatchObject({ vault_id: "v1", title: "Decisions made" });
    expect(screen.getByRole("status").textContent).toMatch(/^Added Decisions made\. The next dream fills it in\./);
    expect(screen.getByText("Decisions made")).toBeTruthy();
    expect(onFiles).toHaveBeenCalledTimes(1);
    // It is not offered twice.
    expect(screen.queryByRole("button", { name: "Add" })).toBeNull();
  });

  it("says what went wrong", async () => {
    json.mockRejectedValueOnce(new Error("Your account is full."));
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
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
