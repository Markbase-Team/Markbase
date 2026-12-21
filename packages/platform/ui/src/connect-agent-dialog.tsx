"use client";

import type { ConnectOption } from "@markbase/shared/connect-links";
import { AgentLogo, hasAgentLogo } from "./agent-logo";
import { ConnectAgentSteps } from "./connect-agent-steps";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./dialog";

// Connecting one agent from the Connections tab, in a dialog: the same steps
// as onboarding shows under the agent picked there (ConnectAgentSteps).

export function ConnectAgentDialog({
  option,
  onClose,
  openLink,
}: {
  option: ConnectOption;
  onClose: () => void;
  /** Opens an agent's own app link; without it the page navigates to it. */
  openLink?: (url: string) => void;
}) {
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="gap-5" data-testid={`agent-dialog-${option.id}`}>
        <DialogHeader className="border-b-0 pb-0">
          <DialogTitle className="flex items-center gap-2.5 text-lg">
            {hasAgentLogo(option.id) && <AgentLogo agent={option.id} className="size-6" />}
            Connect {option.name}
          </DialogTitle>
          <DialogDescription className="sr-only">How to connect {option.name} to Markbase.</DialogDescription>
        </DialogHeader>
        <ConnectAgentSteps option={option} openLink={openLink} />
      </DialogContent>
    </Dialog>
  );
}
