import { describe, expect, it, vi } from "vitest";
import type { CrdtPort, ForksPort, TabMenuPort, VaultsPort } from "@markbase/docs/ui/ports";
import type { AgentBridge, DefaultOpenerBridge } from "../src/preload";
import { desktopDocsPorts, type DocsPortsBridge } from "../src/renderer/dashboard/desktop-ports";

describe("desktopDocsPorts", () => {
  it("answers the site's address with the instance the app talks to, without a trailing slash", async () => {
    const openExternal = vi.fn();
    const vaults = {} as VaultsPort;
    const defaultOpener = {} as DefaultOpenerBridge;
    const bridge: DocsPortsBridge = {
      openExternal,
      auth: { credentials: async () => ({ appUrl: "https://team.example.com/", loggedIn: true }) },
      vaults,
      agent: {} as AgentBridge,
      tabs: {} as TabMenuPort,
      crdt: {} as CrdtPort,
      forks: {} as ForksPort,
      defaultOpener,
    };
    const ports = desktopDocsPorts(bridge);
    expect(await ports.links.siteOrigin?.()).toBe("https://team.example.com");
    ports.links.openExternal("vscode:mcp/install?x");
    expect(openExternal).toHaveBeenCalledWith("vscode:mcp/install?x");
    expect(ports.vaults).toBe(vaults);
    expect(ports.defaultOpener).toBe(defaultOpener);
    expect(ports.localFile).toBeNull();
  });
});
