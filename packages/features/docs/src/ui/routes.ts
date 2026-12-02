/**
 * Where this feature's pages live — named, not spelled out.
 *
 * Augments core's empty `ShellRoutes` so each shell answers with its own path.
 */
declare module "@markbase/ui/navigation" {
  interface ShellRoutes {
    /** The Connections page: one vault's GitHub and Grafana OnCall, or the vault the person is in. */
    connections(vaultId?: string): string;
  }
}

export {};
