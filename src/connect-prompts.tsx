"use client";

import { FIRST_PROMPT, type ConnectOption } from "@markbase/shared/connect-links";
import { CopyField } from "./copy-field";

/**
 * What to send the agent, shown once an agent is picked: for Codex, a way to
 * have it add Markbase itself (no terminal needed), and for every agent the
 * first prompt, so the person stays in their agent and gets a PRD in their
 * vault right away.
 */
export function ConnectPrompts({ option }: { option: ConnectOption }) {
  return (
    <div className="space-y-3">
      {option.ask && (
        <CopyField label={`No terminal? Send this to ${option.name} instead`} value={option.ask} copyLabel={`Copy the request for ${option.name}`} />
      )}
      <CopyField label={`Once it's connected, send this in ${option.name}`} value={FIRST_PROMPT} copyLabel="Copy the prompt" />
    </div>
  );
}
