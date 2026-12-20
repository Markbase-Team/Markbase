// @vitest-environment jsdom
import "./ui/setup";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DocActionSet } from "../src/ui/doc-action-set";
import { TrackingSwitch, trackingLabel } from "../src/ui/tracking-switch";

// The track changes switch in the document's toolbar: always there for
// someone who can edit, so it can be found before there is anything to review.

vi.mock("../src/ui/publish-button", () => ({
  usePublish: () => ({ status: { published: false, url: null }, busy: false }),
  PublishButton: () => null,
  PublishDialog: () => null,
  hasUnpublishedChanges: () => true,
}));

function renderSet(tracking: boolean | null, onTracking?: (on: boolean) => void) {
  return render(
    <DocActionSet
      isOwner={false}
      docId="d1"
      tabDocs={[]}
      title="Doc"
      editable
      canComment
      onOpenShare={() => {}}
      isDesktop
      tracking={tracking}
      onTracking={onTracking}
    />,
  );
}

async function openMenu() {
  const trigger = screen.getByRole("button", { name: "Document actions" });
  trigger.focus();
  fireEvent.keyDown(trigger, { key: "Enter" });
  return screen.findByRole("menu");
}

describe("DocActionSet's track changes switch", () => {
  it("shows the switch in the row and turns tracking off", () => {
    const onTracking = vi.fn();
    renderSet(true, onTracking);
    const sw = screen.getByTestId("tracking-switch");
    expect(sw.textContent).toBe("Track changes on");
    expect(sw.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(sw);
    expect(onTracking).toHaveBeenCalledWith(false);
  });

  it("turns tracking on from the narrow menu", async () => {
    const onTracking = vi.fn();
    renderSet(false, onTracking);
    const menu = await openMenu();
    fireEvent.click(within(menu).getByText("Track changes off"));
    expect(onTracking).toHaveBeenCalledWith(true);
  });

  it("turns tracking off from the narrow menu", async () => {
    const onTracking = vi.fn();
    renderSet(true, onTracking);
    const menu = await openMenu();
    fireEvent.click(within(menu).getByText("Track changes on"));
    expect(onTracking).toHaveBeenCalledWith(false);
  });

  it("has no switch, and no menu, without a tracking state or a way to change it", () => {
    renderSet(null, vi.fn());
    expect(screen.queryByTestId("tracking-switch")).toBeNull();
    expect(screen.queryByRole("button", { name: "Document actions" })).toBeNull();
    renderSet(true);
    expect(screen.queryByTestId("tracking-switch")).toBeNull();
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
