// @vitest-environment jsdom
import "./ui/setup";
import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PANEL_OVERLAY_REM, usePanelOverlay } from "../src/ui/use-panel-overlay";

// The overlay report: the container's width against the rules' breakpoint,
// told once per change, through a ResizeObserver that is let go with the hook.

let width = 1000;
let observed: Element[] = [];
let trigger: () => void = () => {};
const disconnect = vi.fn();
class FakeResizeObserver {
  constructor(private cb: () => void) {
    trigger = () => this.cb();
  }
  observe(el: Element): void {
    observed.push(el);
  }
  unobserve(): void {}
  disconnect(): void {
    disconnect();
  }
}

beforeEach(() => {
  width = 1000;
  observed = [];
  disconnect.mockClear();
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function container(): { current: HTMLElement } {
  const el = document.createElement("div");
  Object.defineProperty(el, "getBoundingClientRect", { value: () => ({ width }) });
  return { current: el };
}

describe("usePanelOverlay", () => {
  it("reports the overlay once per change, against 36rem of the root font size", () => {
    const onChange = vi.fn();
    const ref = container();
    const { unmount } = renderHook(() => usePanelOverlay(ref, onChange));
    expect(observed).toEqual([ref.current]);
    expect(onChange).toHaveBeenCalledWith(false);
    trigger();
    expect(onChange).toHaveBeenCalledTimes(1);
    width = PANEL_OVERLAY_REM * 16 - 1;
    trigger();
    expect(onChange).toHaveBeenLastCalledWith(true);
    width = PANEL_OVERLAY_REM * 16;
    trigger();
    expect(onChange).toHaveBeenLastCalledWith(false);
    expect(onChange).toHaveBeenCalledTimes(3);
    unmount();
    expect(disconnect).toHaveBeenCalled();
  });

  it("does nothing without a container, a listener, or a ResizeObserver", () => {
    const onChange = vi.fn();
    renderHook(() => usePanelOverlay({ current: null }, onChange));
    renderHook(() => usePanelOverlay(container(), undefined));
    expect(onChange).not.toHaveBeenCalled();
    expect(observed).toEqual([]);
    vi.stubGlobal("ResizeObserver", undefined);
    renderHook(() => usePanelOverlay(container(), onChange));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("reads the root font size, and takes 16px when it is not a number", () => {
    document.documentElement.style.fontSize = "20px";
    const onChange = vi.fn();
    width = 36 * 20 - 1;
    renderHook(() => usePanelOverlay(container(), onChange));
    expect(onChange).toHaveBeenCalledWith(true);
    document.documentElement.style.fontSize = "";
    const spy = vi.spyOn(window, "getComputedStyle").mockReturnValue({ fontSize: "" } as CSSStyleDeclaration);
    const again = vi.fn();
    width = 36 * 16 - 1;
    renderHook(() => usePanelOverlay(container(), again));
    expect(again).toHaveBeenCalledWith(true);
    spy.mockRestore();
  });
});
