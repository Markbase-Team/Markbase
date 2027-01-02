// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { AccountMenu } from "../src/account-menu";
import { SidebarProvider } from "../src/sidebar";

// The menu at the foot of the main sidebar, the same on the website and in the Mac app.

beforeAll(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  // jsdom has no PointerEvent, and the menu asks which pointer it was.
  vi.stubGlobal("PointerEvent", class extends MouseEvent {
    pointerType: string;
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerType = init.pointerType ?? "";
    }
  });
});
afterEach(cleanup);

function draw() {
  const [onSettings, onLogOut] = [vi.fn(), vi.fn()];
  render(<SidebarProvider open={false}><AccountMenu name="ada" onSettings={onSettings} onLogOut={onLogOut} /></SidebarProvider>);
  return { onSettings, onLogOut, row: screen.getByRole("button", { name: /ada/ }) };
}

it("opens under the mouse, stays open when it is clicked, and says who is signed in", () => {
  const { row } = draw();
  fireEvent.pointerOver(row, { pointerType: "mouse" });
  expect(screen.getByRole("menu").textContent).toBe("Signed in as adaSettingsLog out");
  fireEvent.pointerDown(row, { pointerType: "mouse", button: 0 });
  expect(screen.getByRole("menu")).toBeTruthy();
});

it("a finger opens it and closes it", () => {
  const { row } = draw();
  const tap = () => fireEvent.pointerDown(row, { pointerType: "touch", button: 0 });
  tap();
  expect(screen.getByRole("menu")).toBeTruthy();
  tap();
  expect(screen.queryByRole("menu")).toBeNull();
});

it("goes to Settings, and logs out", () => {
  const { row, onSettings, onLogOut } = draw();
  const choose = (name: string) => {
    fireEvent.pointerDown(row, { pointerType: "touch", button: 0 });
    fireEvent.click(screen.getByRole("menuitem", { name }));
  };
  choose("Settings");
  expect(onSettings).toHaveBeenCalledTimes(1);
  choose("Log out");
  expect(onLogOut).toHaveBeenCalledTimes(1);
});
