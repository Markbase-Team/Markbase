import type { ReactNode } from "react";
import { vi } from "vitest";
import {
  DocsPortsProvider,
  browserDocsPorts,
  type DefaultOpenerPort,
  type DocsPorts,
  type FolderCheck,
  type MountResult,
  type MountedVault,
  type VaultsPort,
} from "../../src/ui/ports";

/** A desktop's vaults port, every call a mock the test can steer. */
export function fakeVaultsPort(over: Partial<VaultsPort> = {}): VaultsPort {
  return {
    mounted: vi.fn(async (): Promise<MountedVault[]> => []),
    unmounted: vi.fn(async (): Promise<string[]> => []),
    mount: vi.fn(async (): Promise<MountResult> => ({ ok: true, dir: "/Users/me/Markbase/Work" })),
    unmount: vi.fn(async () => ({ ok: true })),
    checkFolder: vi.fn(async (name: string, dir?: string): Promise<FolderCheck> => ({
      dir: dir ?? `/Users/me/Markbase/${name}`,
      markdown: 0,
    })),
    chooseFolder: vi.fn(async () => ({ canceled: true })),
    firstMountOffered: vi.fn(async () => false),
    markFirstMountOffered: vi.fn(async () => {}),
    onMountRequest: vi.fn(() => () => {}),
    index: vi.fn(async () => null),
    onProgress: vi.fn(() => () => {}),
    onDocsChanged: vi.fn(() => () => {}),
    ...over,
  };
}

/** A desktop's default-opener port: something to ask, and a Mac that says yes. */
export function fakeDefaultOpenerPort(over: Partial<DefaultOpenerPort> = {}): DefaultOpenerPort {
  return {
    status: vi.fn(async () => "ask" as const),
    markOffered: vi.fn(async () => {}),
    accept: vi.fn(async () => true),
    ...over,
  };
}

export function withPorts(ports: Partial<DocsPorts>, children: ReactNode) {
  return <DocsPortsProvider value={{ ...browserDocsPorts, ...ports }}>{children}</DocsPortsProvider>;
}
