import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { CHAT_AGENT_NAMES, canFence, fenceFor, isPermission, readPermissions, type ChatAgent, type Fence, type Permission, type Permissions } from "@markbase/agent";

// What each agent may reach on this Mac beside the vaults, as the person set it
// (@markbase/agent/core/permissions). No Electron in this file: main.ts hands
// over where the settings are kept and where the vaults are.

/** As it is kept in the app's settings: what is on, by agent. */
export type KeptPermissions = Partial<Record<ChatAgent, Permission[]>>;

export interface AgentPermissionsOptions {
  load: () => KeptPermissions | undefined;
  save: (kept: KeptPermissions) => void;
  /** Every vault's folder on this Mac. */
  vaults: () => string[];
  /** The app's settings file. Its folder is closed to every agent: one that could write there could turn its own switches on. */
  settingsPath: () => string;
  home: () => string;
  /** Where the agents' own apps are (agents/agent.c). */
  apps: () => string;
  log: (message: string) => void;
  platform?: NodeJS.Platform;
}

export class AgentPermissions {
  constructor(private readonly options: AgentPermissionsOptions) {}

  of = (agent: ChatAgent): Permissions => readPermissions(this.options.load()?.[agent]);

  /** False when that is how it was. */
  set(agent: ChatAgent, permission: unknown, on: boolean): boolean {
    if (!isPermission(permission)) throw new Error("There is no such permission.");
    const now = new Set(this.of(agent));
    if (now.has(permission) === on) return false;
    if (on) now.add(permission);
    else now.delete(permission);
    this.options.save({ ...this.options.load(), [agent]: [...now] });
    return true;
  }

  /** What holds an agent's process to them, working in `cwd`; undefined where macOS is not there to do it. */
  fence(agent: ChatAgent, cwd: string): Fence | undefined {
    const { vaults, settingsPath, home, apps, log, platform } = this.options;
    if (!canFence(platform)) return undefined;
    const fence = fenceFor(this.of(agent), { home: home(), workspaces: [...vaults(), cwd], never: [dirname(settingsPath())] });
    const own = join(apps(), `${CHAT_AGENT_NAMES[agent]} in Markbase.app/Contents/MacOS/agent`);
    if (!existsSync(own)) {
      log(`${own} is missing: macOS will ask in Markbase's name for ${agent}`);
      return fence;
    }
    // Started by its own app, which is then the one macOS names when it asks.
    return (command, args) => {
      const held = fence(command, args);
      return { command: own, args: [held.command, ...held.args] };
    };
  }
}
