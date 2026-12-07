"use client";

import { reportAgentConnect } from "@markbase/shared/analytics/ga";

/**
 * The authorize page's Connect button. It reports connect_agent as it is
 * pressed: the approval goes straight on to the AI app's site, so this page
 * is the last of ours the person sees.
 */
export function ConnectButton({ agent }: { agent: string }) {
  return (
    <button
      type="submit"
      name="decision"
      value="allow"
      onClick={() => reportAgentConnect("connector", agent)}
      className="mt-6 w-full rounded-lg bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground transition hover:brightness-95 active:scale-[0.98]"
    >
      Connect
    </button>
  );
}
