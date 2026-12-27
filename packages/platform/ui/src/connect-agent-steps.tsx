"use client";

import { useState } from "react";
import { Download, ExternalLink } from "lucide-react";
import type { ConnectOption } from "@markbase/shared/connect-links";
import { Button } from "./button";
import { copyText } from "./clipboard";
import { ConnectPrompts } from "./connect-prompts";
import { CopyField } from "./copy-field";

/**
 * An agent connected on a web page (Markbase's listing in Claude's directory)
 * goes there on the press that picks it: there is nothing to do here first.
 * The steps stay on screen, with a button that opens the page again.
 */
export function openAgentPage(option: ConnectOption) {
  if (option.kind === "page" && option.href) window.open(option.href, "_blank", "noopener,noreferrer");
}

/**
 * How to connect one agent, once it is picked: the one definition, shown the
 * same in onboarding and on the Connections tab. In order: the command or the
 * address to copy, the button that opens the agent (its app link, its page,
 * or where the address is pasted; it copies the address on the way), what is
 * left to do in the agent, the way by hand for an app link, and what to send
 * the agent once it is connected.
 */
export function ConnectAgentSteps({ option, openLink }: { option: ConnectOption; openLink?: (url: string) => void }) {
  const [byHand, setByHand] = useState(false);
  const href = option.href ?? "";
  function open() {
    if (option.kind === "link") {
      if (openLink) openLink(href);
      else window.location.href = href;
      return;
    }
    // Started before the new tab takes the focus, which the clipboard needs.
    if (option.copy) void copyText(option.copy, { copied: option.after, failed: null });
    window.open(href, "_blank", "noopener,noreferrer");
  }

  return (
    <div className="space-y-4" data-testid={`connect-steps-${option.id}`}>
      {option.copy && <CopyField value={option.copy} copyLabel={`Copy for ${option.name}`} />}
      {option.kind !== "command" && (
        <Button variant="accent" size="cta" className="w-full" onClick={open}>
          {option.kind === "link" ? `Open in ${option.name}` : `Open ${option.kind === "page" ? "Claude" : option.name}`}
          <ExternalLink />
        </Button>
      )}
      {option.steps ? (
        <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
          {option.steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      ) : (
        <p className="text-sm text-muted-foreground">{option.next}</p>
      )}
      {option.fallback &&
        (byHand ? (
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground">{option.fallback.where}</p>
            <CopyField value={option.fallback.text} copyLabel={`Copy the ${option.name} setup`} />
            <a
              href={option.fallback.getApp}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition hover:text-foreground"
            >
              <Download className="size-3.5" /> Don&apos;t have {option.name}? Get it
            </a>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setByHand(true)}
            className="block text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
          >
            {option.fallback.label ?? "Didn't open? Set up by hand"}
          </button>
        ))}
      <ConnectPrompts option={option} openLink={openLink} />
    </div>
  );
}
