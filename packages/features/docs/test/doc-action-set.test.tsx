// @vitest-environment jsdom
import "./ui/setup";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DocActionSet } from "../src/ui/doc-action-set";
import { TrackingSwitch, trackingLabel } from "../src/ui/tracking-switch";

// The document's header: the Knowledge button beside one menu that holds
// Share, Publish to web and Download.

vi.mock("../src/ui/publish-button", () => ({
  usePublish: () => ({ status: { published: false, url: null }, busy: false }),
  publishLabel: () => "Publish to web",
  PublishDialog: ({ open }: { open: boolean }) => (open ? <p>Publish dialog</p> : null),
}));
vi.mock("../src/ui/knowledge-button", () => ({ KnowledgeButton: ({ docId, vaultId }: { docId: string; vaultId: string }) => <p>{`Knowledge ${docId} ${vaultId}`}</p> }));
const download = vi.fn(async (_filename: string) => {});
vi.mock("../src/ui/download-doc", () => ({ downloadMarkdown: (filename: string) => download(filename) }));

const onOpenShare = vi.fn();
beforeEach(() => {
  onOpenShare.mockReset();
  download.mockClear();
});

function show(over: Partial<Parameters<typeof DocActionSet>[0]> = {}) {
  return render(<DocActionSet isOwner docId="d1" vaultId="v1" tabDocs={[]} title="Doc" editable canComment onOpenShare={onOpenShare} {...over} />);
}

async function openMenu() {
  const trigger = screen.getByRole("button", { name: "Document actions" });
  trigger.focus();
  fireEvent.keyDown(trigger, { key: "Enter" });
  return screen.findByRole("menu");
}
const items = (menu: HTMLElement) => within(menu).getAllByRole("menuitem").map((i) => i.textContent);

describe("DocActionSet", () => {
  it("shows the owner the Knowledge button and one menu, with no track changes switch", async () => {
    show();
    expect(screen.getByText("Knowledge d1 v1")).toBeTruthy();
    expect(screen.queryByTestId("tracking-switch")).toBeNull();
    expect(screen.queryByText("Share")).toBeNull();
    expect(items(await openMenu())).toEqual(["Share", "Publish to web", "Download"]);
  });

  it("does what each item says", async () => {
    show();
    fireEvent.click(within(await openMenu()).getByText("Share"));
    expect(onOpenShare).toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    fireEvent.click(within(await openMenu()).getByText("Download"));
    await waitFor(() => expect(download).toHaveBeenCalledWith("doc"));
    fireEvent.click(within(await openMenu()).getByText("Publish to web"));
    expect(await screen.findByText("Publish dialog")).toBeTruthy();
  });

  it("gives a reader the download and says they cannot edit", async () => {
    show({ isOwner: false, editable: false, canComment: false });
    expect(screen.getByText("Read-only")).toBeTruthy();
    expect(screen.queryByText(/^Knowledge/)).toBeNull();
    expect(items(await openMenu())).toEqual(["Download"]);
  });

  it("gives whoever a document was shared with Share, and leaves Publish and Knowledge to its owner", async () => {
    show({ isOwner: false, canShare: true });
    expect(screen.queryByText(/^Knowledge/)).toBeNull();
    fireEvent.click(within(await openMenu()).getByText("Share"));
    expect(onOpenShare).toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(items(await openMenu())).toEqual(["Share", "Download"]);
  });

  it("has no menu when there is nothing to put in it, and no Knowledge button outside a vault", () => {
    show({ isOwner: false, editable: false, isDesktop: true });
    expect(screen.getByText("Review")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Document actions" })).toBeNull();
    show({ vaultId: null });
    expect(screen.queryByText(/^Knowledge/)).toBeNull();
  });
});

describe("TrackingSwitch", () => {
  it("says the same thing everywhere and holds while busy", () => {
    expect(trackingLabel(true)).toBe("Track changes on");
    expect(trackingLabel(false)).toBe("Track changes off");
    render(<TrackingSwitch on={false} onChange={vi.fn()} disabled />);
    const sw = screen.getByTestId("tracking-switch") as HTMLButtonElement;
    expect(sw.disabled).toBe(true);
    expect(sw.getAttribute("aria-pressed")).toBe("false");
    expect(sw.title).toBe("Edits are not marked");
  });
});
