// @vitest-environment jsdom
import "./setup";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { LocalFile, LocalFilePort } from "../../src/ui/ports";
import { withPorts } from "./fakes";

// A file window's answer to a read macOS refused: what it says, and the two
// ways out it offers. The editor itself is not mounted here (the file never
// reads), so this is the whole of what the page shows for such a file.

vi.mock("../../src/ui/embed-mode", () => ({ useEmbedMode: () => false }));

const { LocalFileDoc, accessDenied, otherAppContainer } = await import("../../src/ui/local-file-doc");

const WECHAT =
  "/Users/me/Library/Containers/com.tencent.xinWeChat/Data/Library/Application Support/com.tencent.xinWeChat/File/notes.md";

function refused(path = WECHAT, errorCode = "EPERM"): LocalFile {
  return { path, dir: path.replace(/\/[^/]+$/, ""), name: "notes.md", content: "", error: `${errorCode}: operation not permitted, open '${path}'`, errorCode };
}

function fakeFilePort(over: Partial<LocalFilePort> = {}): LocalFilePort {
  return {
    save: vi.fn(async () => ({ ok: true as const })),
    setEdited: vi.fn(),
    onChanged: vi.fn(() => () => {}),
    onFlush: vi.fn(() => () => {}),
    retry: vi.fn(async () => null),
    choose: vi.fn(async () => null),
    openPrivacySettings: vi.fn(),
    ...over,
  };
}

describe("otherAppContainer", () => {
  it("names the app whose container a path is inside", () => {
    expect(otherAppContainer(WECHAT)).toBe("com.tencent.xinWeChat");
    expect(otherAppContainer("/Users/me/Library/Group Containers/group.com.apple.notes/x.md")).toBe("group.com.apple.notes");
    expect(otherAppContainer("/Users/me/Documents/x.md")).toBeNull();
  });
});

describe("accessDenied", () => {
  it("is a read the system refused, not any failure", () => {
    expect(accessDenied(refused())).toBe(true);
    expect(accessDenied(refused(WECHAT, "EACCES"))).toBe(true);
    expect(accessDenied(refused(WECHAT, "ENOENT"))).toBe(false);
    expect(accessDenied({ ...refused(), errorCode: undefined })).toBe(false);
  });
});

describe("LocalFileDoc on a file macOS refused", () => {
  it("says which app's data it is in, and offers Settings, a retry and the Open dialog", () => {
    const localFile = fakeFilePort();
    render(withPorts({ localFile }, <LocalFileDoc file={refused()} />));
    expect(screen.getByText("macOS didn't let Markbase read this file")).toBeTruthy();
    expect(screen.getByText(/another app's data \(com\.tencent\.xinWeChat\)/)).toBeTruthy();
    fireEvent.click(screen.getByText("Open System Settings"));
    expect(localFile.openPrivacySettings).toHaveBeenCalledTimes(1);
  });

  it("without a known app, says only that macOS keeps the place", () => {
    render(withPorts({}, <LocalFileDoc file={refused("/Volumes/Other/notes.md")} />));
    expect(screen.getByText(/It is somewhere macOS keeps from other apps/)).toBeTruthy();
    // No port to read with: nothing to press.
    expect(screen.queryByText("Try again")).toBeNull();
  });

  it("a retry that reads hands the file up; one still refused says so", async () => {
    const good: LocalFile = { path: WECHAT, dir: "/d", name: "notes.md", content: "# Hi" };
    const retry = vi.fn().mockResolvedValueOnce(refused()).mockResolvedValueOnce(good);
    const onFile = vi.fn();
    render(withPorts({ localFile: fakeFilePort({ retry }) }, <LocalFileDoc file={refused()} onFile={onFile} />));
    fireEvent.click(screen.getByText("Try again"));
    expect(await screen.findByText("macOS still won't let Markbase read it.")).toBeTruthy();
    expect(onFile).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Try again"));
    await waitFor(() => expect(onFile).toHaveBeenCalledWith(good));
  });

  it("another kind of failure on retry is shown as the host wrote it", async () => {
    const retry = vi.fn(async () => refused(WECHAT, "ENOENT"));
    render(withPorts({ localFile: fakeFilePort({ retry }) }, <LocalFileDoc file={refused()} />));
    fireEvent.click(screen.getByText("Try again"));
    expect(await screen.findByText(/ENOENT: operation not permitted/)).toBeTruthy();
  });

  it("the Open dialog dismissed changes nothing; a bridge that throws is said", async () => {
    const choose = vi.fn().mockResolvedValueOnce(null).mockRejectedValueOnce(new Error("ipc gone")).mockRejectedValueOnce("not even an error");
    const onFile = vi.fn();
    render(withPorts({ localFile: fakeFilePort({ choose }) }, <LocalFileDoc file={refused()} onFile={onFile} />));
    fireEvent.click(screen.getByText("Choose the file…"));
    await waitFor(() => expect(choose).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByText("Choose the file…"));
    expect(await screen.findByText("ipc gone")).toBeTruthy();
    fireEvent.click(screen.getByText("Choose the file…"));
    expect(await screen.findByText("not even an error")).toBeTruthy();
    expect(onFile).not.toHaveBeenCalled();
  });

  it("a read that works without a listener for it is simply not announced", async () => {
    const good: LocalFile = { path: WECHAT, dir: "/d", name: "notes.md", content: "# Hi" };
    const choose = vi.fn(async () => good);
    render(withPorts({ localFile: fakeFilePort({ choose }) }, <LocalFileDoc file={refused()} />));
    fireEvent.click(screen.getByText("Choose the file…"));
    await waitFor(() => expect(choose).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("a failure that is not a refusal keeps the plain message", () => {
    render(withPorts({}, <LocalFileDoc file={refused("/Users/me/notes.md", "ENOENT")} />));
    expect(screen.getByText("This file couldn't be opened")).toBeTruthy();
    expect(screen.queryByText("Try again")).toBeNull();
  });
});
