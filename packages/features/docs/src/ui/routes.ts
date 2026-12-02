/**
 * Where this feature's pages live — named, not spelled out.
 *
 * Augments core's empty `ShellRoutes` so each shell answers with its own path.
 */
declare module "@markbase/ui/navigation" {
  interface ShellRoutes {
    /** The documents surface, on one vault or the one the person was last in. */
    documents(vaultId?: string): string;
    /** The Connections page: one vault's GitHub and Grafana OnCall, or the vault the person is in. */
    connections(vaultId?: string): string;
  }
}

export {};
