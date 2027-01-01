// @vitest-environment jsdom
import "./ui/setup";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PanelTabBar, PANEL_TAB_ICONS } from "../src/ui/panel-tab-bar";

// The buttons of the document's own panel: in order, and a click that opens or closes.

function draw(over: Partial<Parameters<typeof PanelTabBar>[0]> = {}) {
  const onPanelTabChange = vi.fn();
  const onPanelOpenChange = vi.fn();
  render(<PanelTabBar panelTab="timeline" panelOpen={false} onPanelTabChange={onPanelTabChange} onPanelOpenChange={onPanelOpenChange} {...over} />);
  return { onPanelTabChange, onPanelOpenChange };
}

describe("PanelTabBar", () => {
  it("shows Timeline, Analytics, Comments and Live", () => {
    expect(PANEL_TAB_ICONS.map((t) => t.id)).toEqual(["timeline", "analytics", "comments", "live"]);
    draw();
    expect(screen.getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual(["Timeline", "Analytics", "Comments", "Live"]);
  });

  it("opens the panel to a tab, and closes it when the open tab is clicked again", () => {
    const closed = draw();
    fireEvent.click(screen.getByRole("button", { name: "Analytics" }));
    expect(closed.onPanelTabChange).toHaveBeenCalledWith("analytics");
    expect(closed.onPanelOpenChange).toHaveBeenCalledWith(true);
    const open = draw({ panelOpen: true, panelTab: "analytics" });
    fireEvent.click(screen.getAllByRole("button", { name: "Analytics" })[1]);
    expect(open.onPanelTabChange).not.toHaveBeenCalled();
    expect(open.onPanelOpenChange).toHaveBeenCalledWith(false);
    expect(screen.getAllByRole("button", { name: "Analytics" })[1].className).toContain("bg-sidebar-accent");
  });
});
