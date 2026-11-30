// @vitest-environment jsdom
import "./setup";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MountVaultDialog, MountVaultForm } from "../../src/ui/mount-vault-form";
import { fakeVaultsPort, withPorts } from "./fakes";

const work = { id: "v1", name: "Work" };
const home = { id: "v2", name: "Home" };

function form(vaults = fakeVaultsPort(), choices = [work], extra: { onMounted?: () => void; onCancel?: () => void } = {}) {
  const onMounted = extra.onMounted ?? vi.fn();
  const onCancel = extra.onCancel ?? vi.fn();
  const view = render(
    withPorts({ vaults }, <MountVaultForm choices={choices} isFirstMount onMounted={onMounted} onCancel={onCancel} />)
  );
  return { vaults, onMounted, onCancel, view };
}

describe("MountVaultForm", () => {
  it("draws nothing in a browser, which has no folder to mount to", () => {
    const { container } = render(
      withPorts({}, <MountVaultForm choices={[work]} isFirstMount onMounted={() => {}} onCancel={() => {}} />)
    );
    expect(container.textContent).toBe("");
  });

  it("says when every vault is already here", () => {
    const { onCancel } = form(fakeVaultsPort(), []);
    expect(screen.getByText("Every vault is already on this Mac.")).toBeTruthy();
    fireEvent.click(screen.getByText("OK"));
    expect(onCancel).toHaveBeenCalled();
  });

  it("shows the folder it will use and mounts there", async () => {
    const { vaults, onMounted } = form();
    expect(await screen.findByText("~/Markbase/Work")).toBeTruthy();
    expect(vaults.checkFolder).toHaveBeenCalledWith("Work", undefined, "v1");
    fireEvent.click(screen.getByText("Sync to this Mac"));
    await waitFor(() => expect(onMounted).toHaveBeenCalledWith(work, "/Users/me/Markbase/Work"));
    expect(vaults.mount).toHaveBeenCalledWith("v1", "Work", true, "/Users/me/Markbase/Work", false);
  });

  it("uses the folder from the check when the host reports none back", async () => {
    const vaults = fakeVaultsPort({ mount: vi.fn(async () => ({ ok: true })) });
    const { onMounted } = form(vaults);
    await screen.findByText("~/Markbase/Work");
    fireEvent.click(screen.getByText("Sync to this Mac"));
    await waitFor(() => expect(onMounted).toHaveBeenCalledWith(work, "/Users/me/Markbase/Work"));
  });

  it("asks before a folder of many files, and passes the consent", async () => {
    const vaults = fakeVaultsPort({ checkFolder: vi.fn(async () => ({ dir: "/Users/me/notes", markdown: 120 })) });
    form(vaults);
    expect(await screen.findByText(/This folder has 120 markdown files/)).toBeTruthy();
    fireEvent.click(screen.getByText("Sync all 120 files"));
    await waitFor(() => expect(vaults.mount).toHaveBeenCalledWith("v1", "Work", true, "/Users/me/notes", true));
  });

  it("says a refusal and will not sync", async () => {
    const vaults = fakeVaultsPort({ checkFolder: vi.fn(async () => ({ refused: "It overlaps another vault." })) });
    form(vaults);
    expect(await screen.findByText("It overlaps another vault.")).toBeTruthy();
    expect((screen.getByText("Sync to this Mac").closest("button") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Choose a folder")).toBeTruthy();
    fireEvent.submit(screen.getByText("Sync to this Mac").closest("form") as HTMLFormElement);
    expect(vaults.mount).not.toHaveBeenCalled();
  });

  it("treats a check that fails as a refusal", async () => {
    const vaults = fakeVaultsPort({ checkFolder: vi.fn(async () => Promise.reject(new Error("ipc"))) });
    form(vaults);
    expect(await screen.findByText("Couldn't check that folder.")).toBeTruthy();
  });

  it("drops an answer that arrives after it closed", async () => {
    let answer: (c: object) => void = () => {};
    let fail: (e: Error) => void = () => {};
    const vaults = fakeVaultsPort({
      checkFolder: vi
        .fn()
        .mockReturnValueOnce(new Promise((r) => (answer = r)))
        .mockReturnValueOnce(new Promise((_r, j) => (fail = j))),
    });
    const a = form(vaults);
    a.view.unmount();
    answer({ dir: "/late" });
    const b = form(vaults);
    b.view.unmount();
    fail(new Error("late"));
    await Promise.resolve();
    expect(screen.queryByText("/late")).toBeNull();
  });

  it("says why a mount failed, with the host's words or its own", async () => {
    const mount = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, error: "No space left." })
      .mockResolvedValueOnce({ ok: false })
      .mockRejectedValueOnce(new Error("ipc closed"))
      .mockRejectedValueOnce("weird")
      .mockResolvedValueOnce({ ok: false, canceled: true });
    const { onMounted } = form(fakeVaultsPort({ mount }));
    await screen.findByText("~/Markbase/Work");
    const sync = () => fireEvent.click(screen.getByText("Sync to this Mac"));
    sync();
    expect(await screen.findByText("No space left.")).toBeTruthy();
    sync();
    expect(await screen.findByText('Couldn\'t put "Work" on this Mac.')).toBeTruthy();
    sync();
    expect(await screen.findByText("ipc closed")).toBeTruthy();
    sync();
    expect(await screen.findByText('Couldn\'t put "Work" on this Mac.')).toBeTruthy();
    sync();
    await waitFor(() => expect(mount).toHaveBeenCalledTimes(5));
    expect(onMounted).not.toHaveBeenCalled();
  });

  it("picks another folder, says a refused pick, and ignores a dismissal", async () => {
    const chooseFolder = vi
      .fn()
      .mockResolvedValueOnce({ dir: "/Volumes/Notes" })
      .mockResolvedValueOnce({ refused: "It is another vault's." })
      .mockResolvedValueOnce({ canceled: true });
    const vaults = fakeVaultsPort({ chooseFolder });
    form(vaults);
    await screen.findByText("~/Markbase/Work");
    fireEvent.click(screen.getByText("Change"));
    expect(await screen.findByText("/Volumes/Notes")).toBeTruthy();
    expect(vaults.checkFolder).toHaveBeenLastCalledWith("Work", "/Volumes/Notes", "v1");
    fireEvent.click(screen.getByText("Change"));
    expect(await screen.findByText("It is another vault's. Pick another, or leave it to the default.")).toBeTruthy();
    fireEvent.click(screen.getByText("Change"));
    await waitFor(() => expect(chooseFolder).toHaveBeenCalledTimes(3));
    expect(chooseFolder).toHaveBeenCalledWith("Work", true);
  });

  it("lets the person choose among several vaults", async () => {
    const { vaults } = form(fakeVaultsPort(), [work, home]);
    const radios = screen.getAllByRole("radio");
    expect(radios.map((r) => r.getAttribute("aria-checked"))).toEqual(["true", "false"]);
    fireEvent.click(screen.getByText("Home"));
    await waitFor(() => expect(vaults.checkFolder).toHaveBeenLastCalledWith("Home", undefined, "v2"));
    expect(screen.getAllByRole("radio").map((r) => r.getAttribute("aria-checked"))).toEqual(["false", "true"]);
  });
});

describe("MountVaultForm edges", () => {
  it("reads a check with no count as an empty folder", async () => {
    form(fakeVaultsPort({ checkFolder: vi.fn(async () => ({ dir: "/Users/me/x" })) }));
    expect(await screen.findByText("Sync to this Mac")).toBeTruthy();
    expect(screen.queryByText(/markdown files/)).toBeNull();
  });

  it("ignores a submit before the folder check answers, and a second one while syncing", async () => {
    let answer: (c: object) => void = () => {};
    let finish: (r: object) => void = () => {};
    const mount = vi.fn().mockReturnValueOnce(new Promise((r) => (finish = r)));
    const vaults = fakeVaultsPort({ checkFolder: vi.fn().mockReturnValueOnce(new Promise((r) => (answer = r))), mount });
    form(vaults);
    const formEl = () => screen.getByText("Sync to this Mac").closest("form") as HTMLFormElement;
    fireEvent.submit(formEl());
    expect(mount).not.toHaveBeenCalled();
    answer({ dir: "/Users/me/Markbase/Work", markdown: 0 });
    await screen.findByText("~/Markbase/Work");
    fireEvent.submit(formEl());
    fireEvent.submit(formEl());
    expect(mount).toHaveBeenCalledTimes(1);
    finish({ ok: true });
    await waitFor(() => expect(screen.getByText("Sync to this Mac")).toBeTruthy());
  });

  it("does nothing when the vault it had selected left the choices", async () => {
    const vaults = fakeVaultsPort();
    const onMounted = vi.fn();
    const { rerender } = render(
      withPorts({ vaults }, <MountVaultForm choices={[work]} isFirstMount onMounted={onMounted} onCancel={() => {}} />)
    );
    await screen.findByText("~/Markbase/Work");
    rerender(withPorts({ vaults }, <MountVaultForm choices={[home]} isFirstMount onMounted={onMounted} onCancel={() => {}} />));
    fireEvent.click(screen.getByText("Change"));
    fireEvent.submit(screen.getByText("Sync to this Mac").closest("form") as HTMLFormElement);
    await Promise.resolve();
    expect(vaults.chooseFolder).not.toHaveBeenCalled();
    expect(vaults.mount).not.toHaveBeenCalled();
  });
});

describe("MountVaultDialog", () => {
  it("names a single vault, closes on Cancel, and reports a mount", async () => {
    const vaults = fakeVaultsPort();
    const onOpenChange = vi.fn();
    const onMounted = vi.fn();
    const { rerender } = render(
      withPorts({ vaults }, <MountVaultDialog open={false} onOpenChange={onOpenChange} choices={[work]} isFirstMount={false} />)
    );
    expect(screen.queryByText(/Keep/)).toBeNull();
    rerender(
      withPorts(
        { vaults },
        <MountVaultDialog open onOpenChange={onOpenChange} choices={[work]} isFirstMount={false} onMounted={onMounted} />
      )
    );
    expect(screen.getByText("Keep “Work” as files on this Mac")).toBeTruthy();
    fireEvent.click(screen.getByText("Cancel"));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    await screen.findByText("~/Markbase/Work");
    fireEvent.click(screen.getByText("Sync to this Mac"));
    await waitFor(() => expect(onMounted).toHaveBeenCalledWith(work, "/Users/me/Markbase/Work"));
  });

  it("has a general title for several vaults, and works without an onMounted", async () => {
    const vaults = fakeVaultsPort({ checkFolder: vi.fn(async () => ({ dir: "/opt/notes", markdown: 0 })) });
    const onOpenChange = vi.fn();
    render(withPorts({ vaults }, <MountVaultDialog open onOpenChange={onOpenChange} choices={[work, home]} isFirstMount />));
    expect(screen.getByText("Keep your documents as files on this Mac")).toBeTruthy();
    expect(await screen.findByText("/opt/notes")).toBeTruthy();
    fireEvent.click(screen.getByText("Sync to this Mac"));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });
});
