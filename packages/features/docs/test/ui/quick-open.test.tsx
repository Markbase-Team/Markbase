// @vitest-environment jsdom
import "./setup";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PromptProvider } from "@markbase/ui/prompt-dialog";
import { invalidateCache } from "@markbase/ui/app-cache";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { browserDocsPorts, type DocsPorts } from "../../src/ui/ports";
import { LiveNavigation } from "./fakes";

// ⌘P in the documents surface, in a browser and from the desktop's menu. The
// workspace is a stand-in that says which tabs there are; the API is faked.

vi.mock("../../src/funnels", () => ({ docsFunnel: { track: () => {} } }));
vi.mock("../../src/ui/docs-workspace", () => ({
  DocsWorkspace: ({ activeId, tabs }: { activeId: string | null; tabs: unknown[] }) => (
    <p data-testid="showing">{`${activeId ?? "nothing"} of ${tabs.length}`}</p>
  ),
}));
const { DocsShell } = await import("../../src/ui/docs-shell");

const docs = [
  { id: "d1", title: "Roadmap", path: "Roadmap.md" },
  { id: "d2", title: "Launch plan", path: "Work/Launch plan.md" },
  { id: "d3", title: "Pricing", path: "Work/Pricing.md" },
];

beforeEach(() => {
  localStorage.clear();
  invalidateCache();
  // jsdom lays nothing out.
  Element.prototype.scrollIntoView = () => {};
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      const url = new URL(input, "http://localhost");
      const body =
        url.pathname === "/api/v1/vaults"
          ? { vaults: [{ id: "v2", name: "Personal" }] }
          : url.pathname === "/api/v1/me/profile"
            ? { connect_modal_seen: true }
            : { docs: url.pathname === "/api/v1/docs" && url.searchParams.get("vault") ? docs : [], tabs: [], items: [] };
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    })
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function shell(ports: DocsPorts = browserDocsPorts) {
  window.history.replaceState(null, "", "/dashboard/documents/d1?vault=v2");
  render(
    <LiveNavigation>
      <PromptProvider>
        <DocsShell
          userId="u1"
          userName="Ada"
          routing={{
            docUrl: (d, vault) => `/dashboard/documents${d ? `/${d}` : ""}${vault ? `?vault=${vault}` : ""}`,
            idFromPath: (path) => path.split("/")[3] ?? null,
          }}
          ports={ports}
        >
          <div />
        </DocsShell>
      </PromptProvider>
    </LiveNavigation>
  );
  await waitFor(() => expect(showing()).toBe("d1 of 1"));
}

const showing = () => screen.getByTestId("showing").textContent;
/** Press a key on the page; whether the page kept it from the browser. */
const press = (init: KeyboardEventInit) => {
  const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  act(() => void document.body.dispatchEvent(e));
  return e.defaultPrevented;
};
const box = () => screen.findByRole("combobox", { name: "Go to file" });
const files = () => screen.getAllByRole("option").map((o) => o.textContent);

describe("⌘P", () => {
  it("opens the file typed, in the tab you are in", async () => {
    await shell();
    expect(press({ key: "p", metaKey: true })).toBe(true);
    const input = await box();
    await waitFor(() => expect(files()).toHaveLength(3));
    fireEvent.change(input, { target: { value: "pric" } });
    expect(files()).toEqual(["PricingWork"]);
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(showing()).toBe("d3 of 1"));
    expect(screen.queryByRole("combobox", { name: "Go to file" })).toBeNull();

    // The file before this one is on top the next time.
    press({ key: "p", metaKey: true });
    await box();
    expect(files()[0]).toBe("Roadmap");
  });

  it("chooses with the arrows, and opens in a new tab with ⌘Enter", async () => {
    await shell();
    press({ key: "p", metaKey: true });
    const input = await box();
    fireEvent.change(input, { target: { value: "work" } });
    await waitFor(() => expect(files()).toEqual(["Launch planWork", "PricingWork"]));
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(screen.getByRole("option", { selected: true }).textContent).toBe("PricingWork");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(screen.getByRole("option", { selected: true }).textContent).toBe("Launch planWork");
    fireEvent.keyDown(input, { key: "Enter", metaKey: true });
    await waitFor(() => expect(showing()).toBe("d2 of 2"));
  });

  it("leaves Enter to an input method that is still building a word", async () => {
    await shell();
    press({ key: "p", metaKey: true });
    const input = await box();
    await waitFor(() => expect(files()).toHaveLength(3));
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect(showing()).toBe("d1 of 1");
  });

  it("is Ctrl+P where there is no ⌘, which on a Mac stays the caret's", async () => {
    await shell();
    const platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    expect(press({ key: "p", ctrlKey: true })).toBe(false);
    platform.mockReturnValue("Win32");
    expect(press({ key: "p", ctrlKey: true })).toBe(true);
    await box();
  });

  it("comes from the menu on the desktop, which has the key", async () => {
    let command = (_: string) => {};
    await shell({ ...browserDocsPorts, tabMenu: { onCommand: (cb) => ((command = cb), () => {}) } });
    expect(press({ key: "p", metaKey: true })).toBe(false);
    act(() => command("goToFile"));
    await box();
    act(() => command("goToFile"));
    await waitFor(() => expect(screen.queryByRole("combobox", { name: "Go to file" })).toBeNull());
  });
});
