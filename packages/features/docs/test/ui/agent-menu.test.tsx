// @vitest-environment jsdom
import "./setup";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AgentLogo } from "@markbase/ui/agent-logo";
import { AgentLauncherProvider } from "../../src/ui/agent-launcher";
import type { AgentPort } from "../../src/ui/ports";
import { withPorts } from "./fakes";

// The agent button above a document: a menu where there is something to open,
// and straight to connecting an agent where there is not.

let connected: object[] | null = [];
vi.mock("@markbase/ui/agents", () => ({ useConnectedAgents: () => connected }));
let embed = false;
vi.mock("../../src/ui/embed-mode", () => ({ useEmbedMode: () => embed }));
let inTour = false;
const requestConnect = vi.fn();
vi.mock("../../src/ui/onboarding-flow", () => ({ useInTour: () => inTour, requestConnect: () => requestConnect() }));

const { AgentMenu } = await import("../../src/ui/doc-action-set");

const onOpenChange = vi.fn();
function show(agent: AgentPort | null = null, open = false) {
  render(
    withPorts(
      { agent },
      <AgentLauncherProvider>
        <AgentMenu vaultId="v1" docId="d1" open={open} onOpenChange={onOpenChange} />
      </AgentLauncherProvider>
    )
  );
  return screen.getByRole("button", { name: "Open in agent" });
}
/** The menu beside the button. */
async function menuOf(_button: HTMLElement) {
  const button = screen.getByRole("button", { name: "Choose an agent" });
  button.focus();
  fireEvent.keyDown(button, { key: "Enter" });
  return within(await screen.findByRole("menu"));
}
const mac = {} as AgentPort;

beforeEach(() => {
  connected = [];
  embed = false;
  inTour = false;
  requestConnect.mockReset();
  onOpenChange.mockReset();
});

describe("AgentMenu", () => {
  it("in a browser with no agent connected, opens the panel and asks to connect one", () => {
    fireEvent.click(show());
    expect(onOpenChange.mock.calls).toEqual([[true]]);
    expect(requestConnect).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("shows Codex and Grok by their makers' own marks", async () => {
    const menu = await menuOf(show(mac));
    const codex = menu.getByRole("menuitem", { name: "Codex" });
    expect([...codex.querySelectorAll("img")].map((i) => i.getAttribute("src"))).toEqual([
      "/agent-logos/openai-blossom-black.svg",
      "/agent-logos/openai-blossom-white.svg",
    ]);
    const { container } = render(<AgentLogo agent="grok" />);
    const mark = menu.getByRole("menuitem", { name: "Grok" }).querySelector("path")!.getAttribute("d");
    expect(mark).toBe(container.querySelector("path")!.getAttribute("d"));
  });

  it("shows the panel, and hides it when it is shown", () => {
    fireEvent.click(show(mac));
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    cleanup();
    fireEvent.click(show(mac, true));
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    expect(requestConnect).not.toHaveBeenCalled();
  });

  it("is a menu once one is connected, with connecting another in it", async () => {
    connected = [{ agent: "cursor" }];
    fireEvent.click((await menuOf(show())).getByText("Connect an agent"));
    expect(requestConnect).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["on a Mac", () => show(mac)],
    ["while it is not known", () => ((connected = null), show())],
  ])("is a menu %s", async (_when, open) => {
    expect((await menuOf(open())).getByText("Connect an agent")).toBeTruthy();
    expect(requestConnect).not.toHaveBeenCalled();
  });

  it("in the tour it is one click on a Mac too", () => {
    inTour = true;
    fireEvent.click(show(mac));
    expect(onOpenChange.mock.calls).toEqual([[true]]);
  });

  it("does not offer to connect inside an AI app, where they are in their agent", async () => {
    embed = true;
    expect((await menuOf(show())).queryByText("Connect an agent")).toBeNull();
  });

  it("on a Mac that runs them, Codex and Grok open in a tab of the panel", async () => {
    const menu = await menuOf(show({ installed: {} } as AgentPort));
    fireEvent.click(menu.getByText("Grok"));
    expect(onOpenChange.mock.calls).toEqual([[true]]);
    expect(localStorage.getItem("markbase:chat-agent")).toBe("grok");
  });

  it("on the website Markbase's own opens in the panel, and those of a Mac are shown as that", async () => {
    const menu = await menuOf(show({ hosted: {} } as AgentPort));
    for (const name of ["Claude Code", "Codex", "Grok"]) {
      const item = menu.getByRole("menuitem", { name: `${name} Mac app only` });
      expect(item.getAttribute("aria-disabled")).toBe("true");
    }
    fireEvent.click(menu.getByText("Markbase's Claude"));
    expect(onOpenChange.mock.calls).toEqual([[true]]);
  });

  it("where they cannot run, they are not offered", async () => {
    connected = [{ agent: "cursor" }];
    expect((await menuOf(show())).getByText("Codex").getAttribute("aria-disabled")).toBe("true");
  });
});
