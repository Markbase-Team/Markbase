// @vitest-environment jsdom
import type { ReactElement } from "react";
import "./setup";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeVaultsPort, withPorts } from "./fakes";
import { strToU8, zipSync } from "fflate";
// jsdom's File cannot be read (no text() or arrayBuffer()); Node's can, as a browser's does.
import { File as ReadableFile } from "node:buffer";

const request = vi.fn();
const json = vi.fn();
vi.mock("@markbase/shared/api-client", async (original) => ({
  ...(await original<typeof import("@markbase/shared/api-client")>()),
  api: { request: (...a: [string, RequestInit]) => request(...a), json: (...a: [string, RequestInit]) => json(...a) },
}));
const toastSuccess = vi.fn();
const toastError = vi.fn();
vi.mock("sonner", () => ({
  toast: { success: (...a: [string, object | undefined]) => toastSuccess(...a), error: (m: ReactElement<{ children: string }>) => toastError(m.props.children) },
}));
let embed = false;
vi.mock("../../src/ui/embed-mode", () => ({ useEmbedMode: () => embed }));

const { NewVaultForm, NewVaultModal, newVaultCopy } = await import("../../src/ui/new-vault-modal");

function created(vault = { id: "v1", name: "Work" }) {
  return { ok: true, json: async () => ({ vault }) };
}

beforeEach(() => {
  request.mockReset();
  json.mockReset().mockResolvedValue({});
  toastSuccess.mockReset();
  toastError.mockReset();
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
    expect(vaults.mount).toHaveBeenCalledWith("v1", "Work", true, "/Users/me/Markbase/Work", false);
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
    expect(vaults.mount).toHaveBeenCalledWith("v1", "Work", true, "/elsewhere", false);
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
    expect(await screen.findByText("It sits inside another vault. You can also leave it to the default.")).toBeTruthy();
    expect(screen.getByText("~/Markbase/<name>")).toBeTruthy();
    fireEvent.click(screen.getByText("Change"));
    await waitFor(() => expect(chooseFolder).toHaveBeenCalledTimes(3));
  });
});

const NOTION_ID = "0123456789abcdef0123456789abcdef";

/** A file as a folder pick gives it, with its path inside the folder. */
function inFolder(path: string, text: string): ReadableFile {
  const f = new ReadableFile([text], path.split("/").pop() ?? path);
  Object.defineProperty(f, "webkitRelativePath", { value: path });
  return f;
}

/** Hand the hidden input these files, as the browser's picker would. */
function pick(testId: string, files: ReadableFile[]) {
  const input = screen.getByTestId(testId) as HTMLInputElement;
  Object.defineProperty(input, "files", { value: files, configurable: true });
  fireEvent.change(input);
}

function notionZip(): ReadableFile {
  return new ReadableFile([zipSync({ [`Wiki ${NOTION_ID}.md`]: strToU8("# Wiki") })], "export.zip");
}

describe("NewVaultForm: starting from notes made elsewhere, in a browser", () => {
  function form(onDone = vi.fn()) {
    render(withPorts({}, <NewVaultForm isFirstVault onCreated={vi.fn()} onDone={onDone} onCancel={() => {}} />));
    return { onDone };
  }

  it("imports a Notion export: asks for the zip first, names the vault, creates its notes", async () => {
    const { onDone } = form();
    fireEvent.click(screen.getByRole("radio", { name: "Notion" }));
    expect(screen.getByText(/choose Export, then Markdown & CSV/)).toBeTruthy();
    fireEvent.click(screen.getByText("Create vault"));
    expect(screen.getByText("Choose the export zip first.")).toBeTruthy();
    const click = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});
    fireEvent.click(screen.getByText("Choose the export zip"));
    expect(click).toHaveBeenCalled();
    click.mockRestore();
    pick("import-zip", [notionZip()]);
    await screen.findByText("1 note from your Notion export");
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Notion");
    // The button counts the notes in while they go.
    let finish: (v: object) => void = () => {};
    json.mockReturnValueOnce(new Promise<object>((r) => (finish = r)));
    request.mockResolvedValueOnce(created({ id: "v1", name: "Notion" }));
    fireEvent.click(screen.getByText("Create vault"));
    await screen.findByText("Importing 0 of 1");
    await act(async () => finish({}));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(json).toHaveBeenCalledWith(
      "/api/v1/docs",
      expect.objectContaining({ body: JSON.stringify({ title: "Wiki", content: "# Wiki", path: "Wiki.md", vault_id: "v1" }) })
    );
    expect(toastSuccess.mock.calls[0][0]).toBe('"Notion" is ready with 1 note');
    expect(toastError).not.toHaveBeenCalled();
  });

  it("imports an Obsidian folder, keeps a name the person typed, and says what failed", async () => {
    form();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Mine" } });
    fireEvent.click(screen.getByRole("radio", { name: "Obsidian" }));
    expect(screen.getByText("Pick your Obsidian vault folder. Its notes are copied in.")).toBeTruthy();
    pick("import-folder", [inFolder("Work/Home.md", "# Home"), inFolder("Work/Plan.md", "# Plan")]);
    await screen.findByText("2 notes from Work");
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Mine");
    json.mockRejectedValueOnce(new Error("refused"));
    request.mockResolvedValueOnce(created());
    fireEvent.click(screen.getByText("Create vault"));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("1 of 2 notes couldn't be imported."));
  });

  it("says so when there is nothing to import, or it cannot be read; an empty pick does nothing", async () => {
    form();
    fireEvent.click(screen.getByRole("radio", { name: "Obsidian" }));
    pick("import-folder", []);
    pick("import-folder", [inFolder("Work/a.png", "x")]);
    await screen.findByText("No markdown notes there. Pick another.");
    fireEvent.click(screen.getByRole("radio", { name: "Notion" }));
    pick("import-zip", [new ReadableFile(["not a zip"], "bad.zip")]);
    await screen.findByText("Couldn't read that. Pick another.");
    fireEvent.click(screen.getByRole("radio", { name: "Empty" }));
    expect(screen.queryByText("Couldn't read that. Pick another.")).toBeNull();
    expect(screen.queryByText(/Choose the/)).toBeNull();
  });
});

describe("NewVaultForm: starting from notes made elsewhere, on the Mac", () => {
  it("syncs an Obsidian vault where it is, names it after the folder, and notes iCloud", async () => {
    const dir = "/Users/me/Library/Mobile Documents/iCloud~md~obsidian/Documents/Work";
    const vaults = fakeVaultsPort({
      chooseFolder: vi.fn(async () => ({ dir })),
      checkFolder: vi.fn(async (_n: string, d?: string) => ({ dir: d, markdown: 120 })),
    });
    const onDone = vi.fn();
    render(withPorts({ vaults }, <NewVaultForm isFirstVault onCreated={() => {}} onDone={onDone} onCancel={() => {}} />));
    fireEvent.click(screen.getByRole("radio", { name: "Obsidian" }));
    expect(screen.queryByText("Local folder")).toBeNull();
    fireEvent.click(screen.getByText("Choose the vault folder"));
    await screen.findByText("120 notes in Work");
    expect(screen.getByText("This folder syncs with iCloud. Keep Markbase syncing it on one Mac only.")).toBeTruthy();
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Work");
    request.mockResolvedValueOnce(created());
    fireEvent.click(screen.getByText("Create vault"));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(vaults.mount).toHaveBeenCalledWith("v1", "Work", true, dir, true);
    expect(json).not.toHaveBeenCalled();
  });

  it("leaves a folder outside iCloud unremarked, and says why a folder is refused", async () => {
    const chooseFolder = vi
      .fn()
      .mockResolvedValueOnce({ canceled: true })
      .mockResolvedValueOnce({ refused: "That folder is another vault's." })
      .mockResolvedValueOnce({ dir: "/Users/me/Taken" })
      .mockResolvedValueOnce({ dir: "/" });
    const vaults = fakeVaultsPort({
      chooseFolder,
      checkFolder: vi.fn(async (_n: string, d?: string) => (d === "/Users/me/Taken" ? { refused: "Taken." } : { dir: d })),
    });
    render(withPorts({ vaults }, <NewVaultForm isFirstVault={false} onCreated={() => {}} onDone={() => {}} onCancel={() => {}} />));
    fireEvent.click(screen.getByRole("radio", { name: "Obsidian" }));
    fireEvent.click(screen.getByText("Choose the vault folder"));
    await waitFor(() => expect(chooseFolder).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByText("Choose the vault folder"));
    await screen.findByText("That folder is another vault's.");
    fireEvent.click(screen.getByText("Choose the vault folder"));
    await screen.findByText("Taken.");
    fireEvent.click(screen.getByText("Choose the vault folder"));
    await screen.findByText("0 notes in Obsidian");
    expect(screen.queryByText(/syncs with iCloud/)).toBeNull();
  });

  it("imports a Notion export into a new vault, then puts it on this Mac", async () => {
    const vaults = fakeVaultsPort();
    const onDone = vi.fn();
    render(withPorts({ vaults }, <NewVaultForm isFirstVault onCreated={() => {}} onDone={onDone} onCancel={() => {}} />));
    fireEvent.click(screen.getByRole("radio", { name: "Notion" }));
    pick("import-zip", [notionZip()]);
    await screen.findByText("1 note from your Notion export");
    expect(screen.getByText("~/Markbase/Notion")).toBeTruthy();
    request.mockResolvedValueOnce(created({ id: "v1", name: "Notion" }));
    fireEvent.click(screen.getByText("Create vault"));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(json).toHaveBeenCalledTimes(1);
    expect(vaults.mount).toHaveBeenCalledWith("v1", "Notion", true, "/Users/me/Markbase/Notion", false);
  });
});
