"use client";

import { useState } from "react";
import { ExternalLink } from "lucide-react";
import type { ConnectOption } from "@markbase/shared/connect-links";
import { AgentLogo, hasAgentLogo } from "./agent-logo";
import { Button } from "./button";
import { ConnectPrompts } from "./connect-prompts";
import { CopyField } from "./copy-field";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./dialog";

// Connecting one agent, in a dialog with as little in it as will do: the one
// thing to do (a command to copy, an address to copy and the app to open, or
// the app's own link), and one line for what comes after. Each ends at the
// same sign-in in the browser. An app link's by-hand setup waits behind a
// link, for when the app did not open.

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
  const [byHand, setByHand] = useState(false);
  const href = option.href ?? "";
  const open = () =>
    option.kind === "link" ? (openLink ? openLink(href) : (window.location.href = href)) : window.open(href, "_blank", "noopener,noreferrer");

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="gap-5" data-testid={`agent-dialog-${option.id}`}>
        <DialogHeader className="border-b-0 pb-0">
          <DialogTitle className="flex items-center gap-2.5 text-lg">
            {hasAgentLogo(option.id) && <AgentLogo agent={option.id} className="size-6" />}
            Connect {option.name}
          </DialogTitle>
        </DialogHeader>
        {option.copy && <CopyField value={option.copy} copyLabel={`Copy for ${option.name}`} />}
        {option.kind !== "command" && (
          <Button variant="accent" size="cta" className="w-full" onClick={open}>
            {option.kind === "link" ? `Open in ${option.name}` : `Open ${option.kind === "page" ? "Claude" : option.name}`}
            <ExternalLink />
          </Button>
        )}
        <DialogDescription>{option.next}</DialogDescription>
        {option.fallback &&
          (byHand ? (
            <CopyField value={option.fallback.text} copyLabel={`Copy the ${option.name} setup`} />
          ) : (
            <button type="button" onClick={() => setByHand(true)} className="self-start text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
              Set up by hand
            </button>
          ))}
        <ConnectPrompts option={option} openLink={openLink} />
      </DialogContent>
    </Dialog>
  );
}
