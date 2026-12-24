/**
 * Where this feature's pages live — named, not spelled out.
 *
 * Augments core's empty `ShellRoutes` so each shell answers with its own path.
 */
declare module "@markbase/ui/navigation" {
  interface ShellRoutes {
    /** The Webhooks tab: one vault's GitHub and Grafana OnCall. */
    webhooks(vaultId: string): string;
  }
}

export {};
