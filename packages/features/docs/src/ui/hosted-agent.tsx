"use client";

import { useEffect, useSyncExternalStore } from "react";
import { HOSTED_SAYS, type HostedAllowance } from "@markbase/shared/docs";
import { Button } from "@markbase/ui/button";
import { requestConnect } from "./onboarding-flow";
import type { AgentPort } from "./ports";

// What the page shows about Markbase's own agent and no other: how many free
// requests are left, and the way on to an agent of the person's own.

const never = () => () => {};

/** What this account has of Markbase's own agent; null until it is known, and with an agent of their own. */
export function useHostedAllowance(agent: AgentPort | null, vaultId: string | null): HostedAllowance | null {
  const hosted = agent?.hosted;
  const allowance = useSyncExternalStore(hosted?.onChange ?? never, () => hosted?.current() ?? null, () => null);
  useEffect(() => {
    // Not known: sending says what there is.
    if (hosted && vaultId && !hosted.current()) void hosted.read(vaultId).catch(() => {});
  }, [hosted, vaultId]);
  return allowance;
}

/** In place of the message box, or of the first screen's button, when there is no next request. */
export function HostedClosed({ closed }: { closed: NonNullable<HostedAllowance["closed"]> }) {
  return (
    <div className="flex flex-col items-start gap-3 rounded-2xl border bg-background p-3 text-sm" data-testid="hosted-closed">
      <p className="text-pretty">{HOSTED_SAYS[closed]}</p>
      <Button type="button" variant="accent" size="sm" onClick={requestConnect}>
        Connect an agent
      </Button>
    </div>
  );
}
