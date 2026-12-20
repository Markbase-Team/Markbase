"use client";

import { ExternalLink } from "lucide-react";
import { FIRST_PROMPT, type ConnectOption } from "@markbase/shared/connect-links";
import { Button } from "./button";
import { CopyField } from "./copy-field";

/**
 * What to send the agent, shown once an agent is picked: for Codex, a way to
 * have it add Markbase itself (no terminal needed), and for every agent the
 * first prompt, so the person stays in their agent and gets a PRD in their
 * vault right away. Where the agent takes a prompt in a link (ChatGPT,
 * Codex), a button opens it on a new chat with the prompt typed, not sent.
 */
export function ConnectPrompts({ option, openLink }: { option: ConnectOption; openLink?: (url: string) => void }) {
  const promptLink = option.promptLink;
  const openPrompt = (url: string) => {
    if (url.startsWith("https://")) window.open(url, "_blank", "noopener,noreferrer");
    else if (openLink) openLink(url);
    else window.location.href = url;
  };
  return (
    <div className="space-y-3">
      {option.ask && (
        <CopyField label={`No terminal? Send this to ${option.name} instead`} value={option.ask} copyLabel={`Copy the request for ${option.name}`} />
      )}
      <CopyField label={`Once it's connected, send this in ${option.name}`} value={FIRST_PROMPT} copyLabel="Copy the prompt" />
      {promptLink && (
        <Button variant="outline" size="cta" className="w-full" onClick={() => openPrompt(promptLink)}>
          Open in {option.name} with this prompt
          <ExternalLink />
        </Button>
      )}
    </div>
  );
}
