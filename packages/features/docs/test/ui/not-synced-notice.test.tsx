// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NotSyncedNotice } from "../../src/ui/not-synced-notice";
import type { NotSyncedFile } from "../../src/ui/ports";
import { fakeVaultsPort, withPorts } from "./fakes";

afterEach(cleanup);

/** A vault folder whose list of files that are not synced can change. */
function folder(files: NotSyncedFile[]) {
  let tell = (_: { vaultId: string }) => {};
  const vaults = fakeVaultsPort({
    index: vi.fn(async (vaultId: string) => ({ version: 1 as const, vaultId, updatedAt: "", docs: [], ...(vaultId === "v1" && { notSynced: files }) })),
    onDocsChanged: (cb) => ((tell = cb), () => {}),
  });
  return {
    vaults,
    now: async (next: NotSyncedFile[]) => {
      files = next;
      await act(async () => tell({ vaultId: "v1" }));
    },
  };
}
const show = async (vaults: ReturnType<typeof fakeVaultsPort> | null, vaultId = "v1") => {
  const page = render(withPorts({ vaults }, <NotSyncedNotice vaultId={vaultId} />));
  await act(async () => {});
  return page.container;
};

describe("NotSyncedNotice", () => {
  it("says how many, why, and which, and goes when they are synced", async () => {
    const f = folder([{ path: "a.md", reason: "You have 200 documents." }, { path: "b.md", reason: "You have 200 documents." }]);
    const page = await show(f.vaults);
    expect(screen.getByRole("status").textContent).toContain("2 files aren’t synced");
    expect(screen.getAllByText("You have 200 documents.")).toHaveLength(1);
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual(["a.md", "b.md"]);

    await f.now([{ path: "a.md", reason: "Full." }, { path: "clip.mp4", reason: "Too big." }, { path: "d.md", reason: "Full." }]);
    // Each reason once, with its files under it.
    expect(page.querySelector("details > div")?.textContent).toBe("Full.a.mdd.mdToo big.clip.mp4");
    await f.now([{ path: "a.md", reason: "Full." }]);
    expect(page.textContent).toContain("1 file isn’t synced");
    await f.now([]);
    expect(page.textContent).toBe("");
  });

  it("shows nothing in a browser, or for another vault", async () => {
    expect((await show(null)).textContent).toBe("");
    expect((await show(folder([{ path: "a.md", reason: "Full." }]).vaults, "v2")).textContent).toBe("");
  });
});
