"use client";

import { useState } from "react";
import { BookOpen, KeyRound, Loader2, Plus, Trash2 } from "lucide-react";
import { ACCESS_WORDS, type AccountKey, type MeUsage } from "@markbase/shared/account-keys";
import { isDesktopApp } from "@markbase/shared/host";
import { Button } from "@markbase/ui/button";
import { ConnectionRow } from "@markbase/ui/connection-row";
import { RelativeTime } from "@markbase/ui/relative-time";
import { useAccountKeys, useApiUsage } from "./account-keys";
import { ConnectionPage } from "./connection-page";
import { DreamCreditSettings } from "./dream-credit";
import { CreateKeyDialog, RemoveKeyDialog } from "./key-dialogs";
import { useDocsPorts } from "./ports";
import { useSiteOrigin } from "./site-origin";
import { callsLine, UsageChart, usagePeriod } from "./usage-chart";
import { useStartsDreams } from "./use-has-dream";

// The Developer tab, below Connections: the account's API keys, the calls they
// made, and what its dreams took. How to call the API is in the docs, which anyone can open
// (apps/web/content/docs/api.md). The rail lists the tab for the accounts with
// the `dreams` flag (markbase.json); the tab asks the vault, since the
// instance has to be able to run dreams too.

export function DeveloperTab({ vaultId }: { vaultId: string | null }) {
  const on = useStartsDreams(vaultId);
  const origin = useSiteOrigin();
  const { links } = useDocsPorts();
  const docs = origin && (
    <Button variant="outline" onClick={() => links.openExternal(`${origin}/docs/api`)}>
      <BookOpen />
      Read the docs
    </Button>
  );
  return (
    <ConnectionPage title="Developer" action={docs}>
      {on === false ? (
        <p className="mt-4 text-sm text-muted-foreground">This page isn&apos;t on for this vault. Open one of your own to see it.</p>
      ) : on === null || !origin ? (
        <Loader2 className="mt-8 size-4 animate-spin text-muted-foreground" aria-label="Loading" />
      ) : (
        <>
          <Calls origin={origin} />
          <div className="mt-10 pb-8">
            <DreamCreditSettings heading={<h3 className="text-base font-semibold">Dreams</h3>} />
          </div>
        </>
      )}
    </ConnectionPage>
  );
}

/** The keys and what they were used for. */
function Calls({ origin }: { origin: string }) {
  const usage = useApiUsage();
  return (
    <>
      <Keys origin={origin} calls={usage === null || usage === "failed" ? null : usage.keys} />
      <Usage usage={usage} />
    </>
  );
}

function Usage({ usage }: { usage: MeUsage | "failed" | null }) {
  const known = usage !== null && usage !== "failed";
  const total = known ? usage.days.reduce((sum, d) => sum + d.calls, 0) : 0;
  return (
    <section className="mt-10" data-testid="api-usage">
      <h3 className="flex items-baseline gap-2 text-base font-semibold">
        Usage
        {known && <span className="text-sm font-normal text-muted-foreground">{usagePeriod(usage)}</span>}
      </h3>
      {usage === null ? (
        <Loader2 className="mt-4 size-4 animate-spin text-muted-foreground" aria-label="Loading usage" />
      ) : usage === "failed" ? (
        <p className="mt-3 text-sm text-muted-foreground">Couldn&apos;t load your usage. Open this page again to retry.</p>
      ) : total === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">No API calls yet.</p>
      ) : (
        <>
          <p className="mt-3 mb-5">
            <span className="text-2xl font-semibold tracking-tight">{total.toLocaleString()}</span>{" "}
            <span className="text-sm text-muted-foreground">API {total === 1 ? "call" : "calls"}</span>
          </p>
          <UsageChart days={usage.days} />
        </>
      )}
    </section>
  );
}

/** `calls`: how many each key made, by its id; null while nobody can say. */
function Keys({ origin, calls }: { origin: string; calls: MeUsage["keys"] | null }) {
  const { links } = useDocsPorts();
  const keys = useAccountKeys();
  const [creating, setCreating] = useState(false);
  const [removing, setRemoving] = useState<AccountKey | null>(null);
  return (
    <section className="mt-8">
      <div className="flex items-center justify-between gap-3">
        <h3 className="flex items-baseline gap-2 text-base font-semibold">
          API keys
          <span className="text-sm font-normal text-muted-foreground">Your account</span>
        </h3>
        {/* The server makes a key only for a signed-in browser, which the desktop app is not. */}
        <Button variant="accent" size="sm" onClick={() => (isDesktopApp() ? links.openExternal(`${origin}/dashboard/api-keys`) : setCreating(true))}>
          <Plus />
          Create key
        </Button>
      </div>
      {keys === null ? (
        <Loader2 className="mt-4 size-4 animate-spin text-muted-foreground" aria-label="Loading keys" />
      ) : keys === "failed" ? (
        <p className="mt-3 text-sm text-muted-foreground">Couldn&apos;t load your keys. Open this page again to retry.</p>
      ) : keys.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">No keys yet. Create one to call Markbase from your own code.</p>
      ) : (
        <ul className="mt-2">
          {keys.map((key) => (
            <ConnectionRow
              key={key.id}
              testId="api-key"
              mark={<KeyRound className="size-5 text-muted-foreground" />}
              name={key.name}
              meta={
                <>
                  {ACCESS_WORDS[key.access]} · {key.last_used_at ? <>Used <RelativeTime value={key.last_used_at} /></> : "Never used"} · <span className="font-mono text-xs">{key.key_prefix}…</span>
                </>
              }
              trailing={
                <span className="flex shrink-0 items-center gap-3">
                  {calls && <span className="text-sm text-muted-foreground tabular-nums">{callsLine(calls[key.id] ?? 0)}</span>}
                  <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label={`Remove ${key.name}`} onClick={() => setRemoving(key)}>
                    <Trash2 />
                  </Button>
                </span>
              }
            />
          ))}
        </ul>
      )}
      {creating && <CreateKeyDialog onClose={() => setCreating(false)} />}
      {removing && <RemoveKeyDialog apiKey={removing} onClose={() => setRemoving(null)} />}
    </section>
  );
}
