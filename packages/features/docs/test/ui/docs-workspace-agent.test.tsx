// @vitest-environment jsdom
import "./setup";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { beforeAll, expect, it, vi } from "vitest";
import { AgentLauncherProvider } from "../../src/ui/agent-launcher";
import { DocsStoreProvider } from "../../src/ui/docs-store";
import { DocsWorkspace } from "../../src/ui/docs-workspace";
import type { AgentPort } from "../../src/ui/ports";
import { fakeNavigation, withNavigation, withPorts } from "./fakes";

// The agents' button at the end of the top strip, with no document open.

vi.mock("@markbase/ui/agents", () => ({ useConnectedAgents: () => [] }));
vi.mock("../../src/ui/agent-panel", () => ({ AgentPanel: ({ vaultId, agentName }: { vaultId: string; agentName: string }) => <p>{`${agentName} in ${vaultId}`}</p> }));

beforeAll(() => vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} }));

const no = () => {};
const blank = (agent: AgentPort | null, over: Partial<ComponentProps<typeof DocsWorkspace>> = {}) =>
  withNavigation(
    fakeNavigation(),
    withPorts(
      { agent },
      <DocsStoreProvider>
        <AgentLauncherProvider>
          <DocsWorkspace
            tabs={[]} activeTabId={null} activeId={null} vaultId="v1" userId="u1" userName="Ada"
            canBack={false} canForward={false} onBack={no} onForward={no} onSelectTab={no} onCloseTab={no}
            onCloseOtherTabs={no} onCloseAllTabs={no} onPinTab={no} onNewTab={no} onCloseActiveTab={no}
            pinnedActive={false} sidebarCollapsed={false} isDesktop={false} onEmptyPage={no}
            {...over}
          />
        </AgentLauncherProvider>
      </DocsStoreProvider>
    )
  );
const hosted = { hosted: { current: () => null, onChange: () => () => {}, read: async () => {} } } as unknown as AgentPort;
const mac = {} as AgentPort;
const button = () => screen.queryByRole("button", { name: "Open in agent" });

it.each([["the website", hosted], ["the Mac", mac]])("on %s, a blank tab has the button, which shows the panel and hides it", (_where, agent) => {
  render(blank(agent));
  expect(screen.queryByRole("button", { name: "Timeline" })).toBeNull();
  fireEvent.click(button()!);
  expect(screen.getByText(/ in v1$/)).toBeTruthy();
  fireEvent.click(button()!);
  expect(screen.queryByText(/ in v1$/)).toBeNull();
});

it("goes by the vault in the sidebar", () => {
  const { rerender } = render(blank(hosted));
  rerender(blank(hosted, { vaultId: "v2" }));
  fireEvent.click(button()!);
  expect(screen.getByText(/ in v2$/)).toBeTruthy();
});

it("is not beside the first question, which is put to the agent itself", () => {
  render(blank(hosted, { firstAsk: { onAsked: no } }));
  expect(button()).toBeNull();
});
