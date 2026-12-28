// @vitest-environment jsdom
import "./setup";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TrashedDoc, VaultTrash } from "@markbase/shared/docs";

// The Trash window: what a vault's trash holds, and bringing one back.

const json = vi.fn<(path: string, init?: RequestInit) => Promise<VaultTrash | { ok: true }>>();
vi.mock("@markbase/shared/api-client", () => ({ api: { json: (path: string, init?: RequestInit) => json(path, init) } }));
const said = { success: vi.fn(), error: vi.fn() };
vi.mock("sonner", () => ({ toast: { success: (m: string) => said.success(m), error: (m: string) => said.error(m) } }));

const { TrashDialog } = await import("../../src/ui/trash-dialog");

const doc = (over: Partial<TrashedDoc>): TrashedDoc => ({ id: "d1", title: "Plan", path: "Work/Plan.md", deleted_at: new Date().toISOString(), tab_of: null, ...over });
const onRestored = vi.fn();
const onClose = vi.fn();
const open = async () => {
  render(<TrashDialog vault={{ id: "v 1", name: "Work" }} onClose={onClose} onRestored={onRestored} />);
  await act(async () => {});
};

beforeEach(() => {
  for (const f of [json, said.success, said.error, onRestored, onClose]) f.mockReset();
});

describe("the Trash window", () => {
  it("says where each document goes back to", async () => {
    json.mockResolvedValue({ docs: [doc({}), doc({ id: "d2", title: "", path: "a.md" }), doc({ id: "d3", title: "Costs", path: null, tab_of: "Budget" }), doc({ id: "d4", title: "Other", path: null, tab_of: "" })], more: true });
    await open();
    expect(json).toHaveBeenCalledWith("/api/v1/vaults/v%201/trash", { cache: "no-store" });
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      expect.stringMatching(/^PlanWork, deleted/),
      expect.stringMatching(/^UntitledTop of the vault, deleted/),
      expect.stringMatching(/^CostsTab in Budget, deleted/),
      expect.stringMatching(/^OtherTab in Untitled, deleted/),
    ]);
    expect(screen.getByText("Only the newest are shown.")).toBeTruthy();
  });

  it("has the dream's logo on a file the dream wrote, and a page on any other", async () => {
    json.mockResolvedValue({ docs: [doc({}), doc({ id: "d2", title: "Fleet", path: "dream/fleet.md" })], more: false });
    await open();
    expect(screen.getAllByRole("listitem").map((li) => li.querySelector("[data-testid=dream-logo]") !== null)).toEqual([false, true]);
  });

  it("brings one back, tells the shell, and asks again", async () => {
    json.mockResolvedValueOnce({ docs: [doc({})], more: false }).mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce({ docs: [], more: false });
    await open();
    fireEvent.click(screen.getByLabelText("Restore Plan"));
    await waitFor(() => screen.getByText("Nothing here."));
    expect(json).toHaveBeenNthCalledWith(2, "/api/v1/docs/d1/untrash", { method: "POST" });
    expect(onRestored).toHaveBeenCalledTimes(1);
    expect(said.success).toHaveBeenCalledWith("Restored Plan");
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });

  it("keeps the list when a restore fails, and names an untitled one", async () => {
    json.mockResolvedValueOnce({ docs: [doc({ title: "" })], more: false }).mockRejectedValueOnce(new Error("Offline")).mockRejectedValueOnce(new Error("")).mockResolvedValue({ ok: true });
    await open();
    const button = () => screen.getByLabelText("Restore Untitled") as HTMLButtonElement;
    for (const words of ["Offline", "Couldn't restore it."]) {
      fireEvent.click(button());
      await waitFor(() => expect(said.error).toHaveBeenLastCalledWith(words));
      await waitFor(() => expect(button().disabled).toBe(false));
    }
    expect(onRestored).not.toHaveBeenCalled();
    json.mockReset().mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce({ docs: [], more: false });
    fireEvent.click(button());
    await waitFor(() => expect(said.success).toHaveBeenCalledWith("Restored Untitled"));
  });

  it("says when it cannot open, and tries again", async () => {
    json.mockRejectedValueOnce(new Error("Offline")).mockRejectedValueOnce(new Error("")).mockResolvedValueOnce({ docs: [], more: false });
    await open();
    screen.getByText("Offline");
    fireEvent.click(screen.getByText("Try again"));
    await waitFor(() => screen.getByText("Couldn't open the trash."));
    fireEvent.click(screen.getByText("Try again"));
    await waitFor(() => screen.getByText("Nothing here."));
  });
});
