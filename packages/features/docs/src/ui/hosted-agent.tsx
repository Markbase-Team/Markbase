"use client";

import { Fragment, useEffect, useSyncExternalStore } from "react";
import { Check, ChevronDown } from "lucide-react";
import { HOSTED_SAYS, type HostedAllowance, type HostedModel } from "@markbase/shared/docs";
import { Button } from "@markbase/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@markbase/ui/dropdown-menu";
import { readLocal, writeLocal } from "./local-store";
import { requestConnect } from "./onboarding-flow";
import type { AgentPort } from "./ports";

// What the page shows about Markbase's own agent and no other: how many free
// requests are left, which model it works with, and the way on to an agent of
// the person's own.

const never = () => () => {};

/** What this account has of Markbase's Claude; null until it is known, and with an agent of their own. */
export function useHostedAllowance(agent: AgentPort | null, vaultId: string | null): HostedAllowance | null {
  const hosted = agent?.hosted;
  const allowance = useSyncExternalStore(hosted?.onChange ?? never, () => hosted?.current() ?? null, () => null);
  useEffect(() => {
    // Not known: sending says what there is.
    if (hosted && vaultId && !hosted.current()) void hosted.read(vaultId).catch(() => {});
  }, [hosted, vaultId]);
  return allowance;
}

const MODEL_KEY = "markbase:hosted-model";
const choosers = new Set<() => void>();
const NO_MODELS: readonly HostedModel[] = [];

/** Answer with this model from now on, in any conversation. */
function chooseHostedModel(id: string): void {
  writeLocal(MODEL_KEY, id);
  for (const heard of choosers) heard();
}

function onChoice(heard: () => void): () => void {
  choosers.add(heard);
  return () => void choosers.delete(heard);
}

/** The models Markbase's own agent can work with, and the one it does: theirs, while it is still offered. Null where there is nothing to choose. */
export function useHostedModel(agent: AgentPort | null): { models: readonly HostedModel[]; model: HostedModel } | null {
  const hosted = agent?.hosted;
  const models = useSyncExternalStore(hosted?.onChange ?? never, () => hosted?.models() ?? NO_MODELS, () => NO_MODELS);
  const chosen = useSyncExternalStore(onChoice, () => readLocal(MODEL_KEY), () => null);
  if (models.length < 2) return null;
  return { models, model: models.find((m) => m.id === chosen) ?? models[0] };
}

/** Which model answers next, beside the message box. */
export function HostedModelPicker({ models, model }: { models: readonly HostedModel[]; model: HostedModel }) {
  const makers = [...new Set(models.map((m) => m.maker))];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Model: ${model.name}`}
          title="Choose a model"
          className="flex h-7 min-w-0 items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground transition hover:bg-muted hover:text-foreground"
        >
          <span className="truncate">{model.name}</span>
          <ChevronDown className="size-3 shrink-0 opacity-60" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" className="w-64">
        {makers.map((maker) => (
          <Fragment key={maker}>
            <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">{maker}</DropdownMenuLabel>
            {models.filter((m) => m.maker === maker).map((m) => (
              <DropdownMenuItem key={m.id} onSelect={() => chooseHostedModel(m.id)}>
                <span className="flex min-w-0 flex-col">
                  <span>{m.name}</span>
                  {/* An account's free requests end at an amount of money too. */}
                  {m.price.output > models[0].price.output && <span className="text-xs text-muted-foreground">Uses up free requests sooner</span>}
                </span>
                {m === model && <Check className="ml-auto size-4" />}
              </DropdownMenuItem>
            ))}
          </Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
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
