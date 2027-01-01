"use client";

import type { AgentHere } from "@markbase/shared/docs";
import { cn } from "@markbase/ui/utils";
import { agentMark } from "./doc-agents";
import { authorColor, logoOf } from "./doc-inline-changes";

/** How many agents have a circle of their own; the rest are a number. */
const CIRCLES = 4;

/**
 * The agents on this page, above it. A click on one goes to where it is. In a
 * narrow column there is room for the circles alone; the cursor has the name.
 */
export function AgentsHereBar({ agents, onGoTo }: { agents: readonly AgentHere[]; onGoTo: (name: string) => void }) {
  if (agents.length === 0) return null;
  // Those doing something first.
  const shown = [...agents].sort((a, b) => Number(b.doing !== null) - Number(a.doing !== null)).slice(0, CIRCLES);
  const only = agents.length === 1 ? agents[0] : null;
  return (
    <div className="flex min-w-0 items-center gap-2" data-testid="agents-here">
      <ul className="flex shrink-0 -space-x-1.5">
        {shown.map((a) => (
          <li key={a.name}>
            <button
              type="button"
              onClick={() => onGoTo(a.name)}
              title={a.doing ? `${a.name} is ${a.doing}` : `${a.name} is here`}
              aria-label={`Go to ${a.name}`}
              className="relative flex size-6 items-center justify-center rounded-full text-[11px] font-semibold text-white ring-2 ring-background"
              style={{ backgroundColor: authorColor(a.name) }}
            >
              {a.doing && <span className="absolute inset-0 animate-ping rounded-full opacity-40 motion-reduce:hidden" style={{ backgroundColor: authorColor(a.name) }} />}
              {logoOf({ name: a.name, agent: true }) ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={logoOf({ name: a.name, agent: true })!} alt="" aria-hidden="true" className="relative size-6 rounded-full" />
              ) : (
                <span className="relative">{agentMark(a.name)}</span>
              )}
            </button>
          </li>
        ))}
      </ul>
      <span className={cn("truncate text-xs text-muted-foreground @max-lg:hidden", !only && "tabular-nums")}>
        {only ? `${only.name}${only.doing ? ` · ${only.doing}` : ""}` : `${agents.length} agents here`}
      </span>
    </div>
  );
}
