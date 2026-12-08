// @vitest-environment jsdom
import "./ui/setup";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PanelTabBar, PANEL_TAB_ICONS } from "../src/ui/panel-tab-bar";

// The panel's tab bar in the top strip: the five tabs in order, a click
// that opens or closes, and the left edge drawn only while the panel has a
// column of its own below to continue it.

function draw(over: Partial<Parameters<typeof PanelTabBar>[0]> = {}) {
  const onPanelTabChange = vi.fn();
  const onPanelOpenChange = vi.fn();
  const { container } = render(<PanelTabBar panelTab="timeline" panelOpen={false} overlay={false} onPanelTabChange={onPanelTabChange} onPanelOpenChange={onPanelOpenChange} {...over} />);
  return { onPanelTabChange, onPanelOpenChange, bar: container.querySelector("[data-testid=panel-tab-bar]") as HTMLElement };
}

describe("PanelTabBar", () => {
  it("shows Flags first, then Timeline, Analytics, Comments and History, and the agent's control after them", () => {
    expect(PANEL_TAB_ICONS.map((t) => t.id)).toEqual(["flags", "timeline", "analytics", "comments", "history"]);
    draw({ agent: <button type="button">Agent</button> });
    expect(screen.getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual(["Flags", "Timeline", "Analytics", "Comments", "History", "Agent"]);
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
    expect(screen.getAllByRole("button", { name: "Analytics" })[1].className).toContain("bg-muted");
    fireEvent.click(screen.getByRole("button", { name: "Collapse panel" }));
    expect(open.onPanelOpenChange).toHaveBeenLastCalledWith(false);
  });

  it("draws the panel's edge only beside the document: not closed, not over it", () => {
    expect(draw().bar.className).not.toContain("border-l");
    const beside = draw({ panelOpen: true }).bar;
    expect(beside.className).toContain("border-l");
    expect(beside.style.width).toBe("var(--doc-panel-w, 320px)");
    const over = draw({ panelOpen: true, overlay: true }).bar;
    expect(over.className).not.toContain("border-l");
    expect(over.style.width).toBe("");
    expect(screen.getAllByRole("button", { name: "Collapse panel" })).toHaveLength(2);
  });
});
