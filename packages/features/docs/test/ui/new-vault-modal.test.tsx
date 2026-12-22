// @vitest-environment jsdom
import "./setup";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeVaultsPort, withPorts } from "./fakes";

const request = vi.fn();
vi.mock("@markbase/shared/api-client", () => ({ api: { request: (...a: [string, RequestInit]) => request(...a) } }));
const toastSuccess = vi.fn();
vi.mock("sonner", () => ({ toast: { success: (...a: [string, object | undefined]) => toastSuccess(...a) } }));
let embed = false;
vi.mock("../../src/ui/embed-mode", () => ({ useEmbedMode: () => embed }));

const { NewVaultForm, NewVaultModal, newVaultCopy } = await import("../../src/ui/new-vault-modal");

function created(vault = { id: "v1", name: "Work" }) {
  return { ok: true, json: async () => ({ vault }) };
}

beforeEach(() => {
  request.mockReset();
  toastSuccess.mockReset();
  embed = false;
});

describe("newVaultCopy", () => {
  it("is one line saying what to do", () => {
    expect(newVaultCopy(true, true)).toEqual({
      title: "Create your first vault",
      description: "Name it and choose where it lives on your Mac.",
    });
    expect(newVaultCopy(false, false)).toEqual({ title: "New vault", description: "Give it a name." });
  });
});

describe("NewVaultModal", () => {
  it("renders the form only while open, and closes on Cancel and after Create", async () => {
    const onOpenChange = vi.fn();
    const onCreated = vi.fn();
    const { rerender } = render(
      withPorts({}, <NewVaultModal open={false} onOpenChange={onOpenChange} onCreated={onCreated} isFirstVault={false} />)
    );
    expect(screen.queryByText("New vault")).toBeNull();

    rerender(withPorts({}, <NewVaultModal open onOpenChange={onOpenChange} onCreated={onCreated} isFirstVault={false} />));
    expect(screen.getByText("New vault")).toBeTruthy();
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("");
    fireEvent.click(screen.getByText("Cancel"));
    expect(onOpenChange).toHaveBeenCalledWith(false);

    onOpenChange.mockReset();
    request.mockResolvedValueOnce(created());
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Work" } });
    fireEvent.click(screen.getByText("Create vault"));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(onCreated).toHaveBeenCalledWith({ id: "v1", name: "Work" });
  });
});

describe("NewVaultForm in a browser", () => {
  function form(onCreated = vi.fn(), onDone = vi.fn(), isFirstVault = true) {
    render(withPorts({}, <NewVaultForm isFirstVault={isFirstVault} onCreated={onCreated} onDone={onDone} onCancel={() => {}} />));
    return { onCreated, onDone };
  }

  it("starts a first vault named, offers the download, and creates it with a toast", async () => {
    const { onCreated, onDone } = form();
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("First Vault");
    expect(screen.getByText("Cancel")).toBeTruthy();
    expect(screen.getByText(/Download for Mac/)).toBeTruthy();
    request.mockResolvedValueOnce(created());
    fireEvent.click(screen.getByText("Create vault"));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(request).toHaveBeenCalledWith("/api/v1/vaults", expect.objectContaining({ method: "POST", body: JSON.stringify({ name: "First Vault" }) }));
    expect(onCreated).toHaveBeenCalledWith({ id: "v1", name: "Work" });
    const [title, opts] = toastSuccess.mock.calls[0];
    expect(title).toBe('"Work" is ready');
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const gtag = vi.fn();
    Object.assign(window, { gtag });
    (opts as { action: { onClick: () => void } }).action.onClick();
    expect(open).toHaveBeenCalledWith(expect.stringContaining("Markbase-arm64.dmg"), "_blank", "noopener");
    // Google Analytics hears about the download.
    expect(gtag).toHaveBeenCalledWith("event", "file_download", expect.objectContaining({ file_name: "Markbase-arm64.dmg" }));
    Reflect.deleteProperty(window, "gtag");
  });

  it("inside an AI app's card: no download, and a plain toast", async () => {
    embed = true;
    form();
    expect(screen.queryByText(/Download for Mac/)).toBeNull();
    request.mockResolvedValueOnce(created());
    fireEvent.click(screen.getByText("Create vault"));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('"Work" is ready', undefined));
  });

  it("in onboarding: no download, and a plain toast", async () => {
    render(withPorts({}, <NewVaultForm isFirstVault onCreated={vi.fn()} onDone={vi.fn()} onCancel={() => {}} offerDownload={false} />));
    expect(screen.queryByText(/Download for Mac/)).toBeNull();
    request.mockResolvedValueOnce(created());
    fireEvent.click(screen.getByText("Create vault"));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('"Work" is ready', undefined));
  });

  it("does nothing without a name, and nothing twice while saving", async () => {
    form(vi.fn(), vi.fn(), false);
    const name = screen.getByLabelText("Name");
    fireEvent.submit(name.closest("form") as HTMLFormElement);
    expect(request).not.toHaveBeenCalled();
    let finish: (v: object) => void = () => {};
    request.mockReturnValueOnce(new Promise((r) => (finish = r)));
    fireEvent.change(name, { target: { value: "Work" } });
    fireEvent.submit(name.closest("form") as HTMLFormElement);
    fireEvent.submit(name.closest("form") as HTMLFormElement);
    expect(request).toHaveBeenCalledTimes(1);
    await act(async () => finish(created()));
  });

  it("says the server's refusal, a generic one, and a failed request", async () => {
    form();
    request.mockResolvedValueOnce({ ok: false, json: async () => ({ error: "Too many vaults." }) });
    fireEvent.click(screen.getByText("Create vault"));
    expect(await screen.findByText("Too many vaults.")).toBeTruthy();

    request.mockResolvedValueOnce({ ok: true, json: async () => ({}) });
    fireEvent.click(screen.getByText("Create vault"));
    expect(await screen.findByText("Couldn't create the vault.")).toBeTruthy();

    request.mockRejectedValueOnce(new Error("offline"));
    fireEvent.click(screen.getByText("Create vault"));
    await waitFor(() => expect(request).toHaveBeenCalledTimes(3));
    expect(await screen.findByText("Couldn't create the vault.")).toBeTruthy();
  });
});

describe("NewVaultForm on desktop", () => {
  it("shows the default folder, creates, then mounts there", async () => {
    const vaults = fakeVaultsPort();
    const onDone = vi.fn();
    render(withPorts({ vaults }, <NewVaultForm isFirstVault onCreated={() => {}} onDone={onDone} onCancel={() => {}} />));
    expect(screen.getByText("~/Markbase/First Vault")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "" } });
    expect(screen.getByText("~/Markbase/<name>")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Work" } });
    request.mockResolvedValueOnce(created());
    fireEvent.click(screen.getByText("Create vault"));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(vaults.checkFolder).toHaveBeenCalledWith("Work", undefined);
    expect(vaults.mount).toHaveBeenCalledWith("v1", "Work", true, "/Users/me/Markbase/Work");
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it("a mount that fails never blocks the created vault", async () => {
    const vaults = fakeVaultsPort({ mount: vi.fn(async () => Promise.reject(new Error("disk"))) });
    const onDone = vi.fn();
    render(withPorts({ vaults }, <NewVaultForm isFirstVault onCreated={() => {}} onDone={onDone} onCancel={() => {}} />));
    request.mockResolvedValueOnce(created());
    fireEvent.click(screen.getByText("Create vault"));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
  });

  it("a refused folder opens the picker; dismissing it creates nothing, picking one goes on", async () => {
    const chooseFolder = vi
      .fn()
      .mockResolvedValueOnce({ canceled: true })
      .mockResolvedValueOnce({ dir: "/elsewhere" });
    const vaults = fakeVaultsPort({
      checkFolder: vi.fn(async () => ({ refused: "It belongs to another vault." })),
      chooseFolder,
    });
    const onDone = vi.fn();
    render(withPorts({ vaults }, <NewVaultForm isFirstVault onCreated={() => {}} onDone={onDone} onCancel={() => {}} />));
    fireEvent.click(screen.getByText("Create vault"));
    expect(await screen.findByText("It belongs to another vault.")).toBeTruthy();
    expect(request).not.toHaveBeenCalled();

    request.mockResolvedValueOnce(created());
    fireEvent.click(screen.getByText("Create vault"));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(vaults.mount).toHaveBeenCalledWith("v1", "Work", true, "/elsewhere");
  });

  it("the folder row picks a folder, says a refusal, and ignores a dismissal", async () => {
    const chooseFolder = vi
      .fn()
      .mockResolvedValueOnce({ dir: "/picked" })
      .mockResolvedValueOnce({ refused: "It sits inside another vault." })
      .mockResolvedValueOnce({ canceled: true });
    const vaults = fakeVaultsPort({ chooseFolder });
    render(withPorts({ vaults }, <NewVaultForm isFirstVault={false} onCreated={() => {}} onDone={() => {}} onCancel={() => {}} />));
    fireEvent.click(screen.getByText("Change"));
    expect(await screen.findByText("/picked")).toBeTruthy();
    fireEvent.click(screen.getByText("Change"));
    expect(await screen.findByText("It sits inside another vault. Pick another, or leave it to the default.")).toBeTruthy();
    expect(screen.getByText("~/Markbase/<name>")).toBeTruthy();
    fireEvent.click(screen.getByText("Change"));
    await waitFor(() => expect(chooseFolder).toHaveBeenCalledTimes(3));
  });
});
