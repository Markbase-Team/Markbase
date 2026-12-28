"use client";

import { ExternalLink, Loader2 } from "lucide-react";
import { DOC_ENDPOINTS } from "@markbase/shared/docs";
import { API_PATH_PREFIX } from "@markbase/shared/docs/openapi";
import { Button } from "@markbase/ui/button";
import { ConnectionPage } from "./connection-page";
import { DreamApiGuide } from "./dream-api-guide";
import { ONLY_DREAMS_COST } from "./dream-credit";
import { useDocsPorts } from "./ports";
import { useSiteOrigin } from "./site-origin";
import { useStartsDreams } from "./use-has-dream";

// The Developer tab, below Connections: Markbase from a program of your own.
// A key, a first dream to paste, and the calls for documents and for dreams. The rail lists it for the
// accounts with the `dreams` flag (markbase.json); the tab asks the vault, since
// the instance has to be able to run dreams too.

/** The calls most programs need for documents and vaults. The rest are in the instance's openapi.json. */
export const DOCUMENT_CALLS: readonly string[] = [
  "docs_listVaults",
  "docs_createVault",
  "docs_listDocs",
  "docs_searchDocs",
  "docs_createDoc",
  "docs_readDoc",
  "docs_editDoc",
  "docs_deleteDoc",
];

/** The calls that run a dream and read what it did, in the order a developer needs them. */
export const DREAM_CALLS: readonly string[] = [
  "docs_startRun",
  "docs_listRuns",
  "docs_readRun",
  "docs_stopRun",
  "docs_listFindings",
  "docs_listPages",
  "docs_readPage",
  "docs_setDreamSettings",
];

export function DeveloperTab({ vaultId }: { vaultId: string | null }) {
  const on = useStartsDreams(vaultId);
  const origin = useSiteOrigin();
  return (
    <ConnectionPage title="Developer">
      {on === false ? (
        <p className="mt-4 text-sm text-muted-foreground">Dreams are not on for this vault. Open one of your own to use the API.</p>
      ) : on === null || !origin ? (
        <Loader2 className="mt-8 size-4 animate-spin text-muted-foreground" aria-label="Loading" />
      ) : (
        <DreamApi origin={origin} />
      )}
    </ConnectionPage>
  );
}

function DreamApi({ origin }: { origin: string }) {
  const { links } = useDocsPorts();
  return (
    <>
      <p className="mt-2 text-sm text-muted-foreground">
        Read and write your documents, and run dreams over them, from your own code. A dream reads the documents in a vault, finds text that is outdated or contradictory, and keeps pages about what is in it.
      </p>
      <p className="mt-2 text-sm text-muted-foreground">Your documents stay in your Markbase vault. A dream reads them there and writes its pages back. {ONLY_DREAMS_COST}</p>
      {/* Keys are made on the website, also for the desktop app. */}
      <Button variant="accent" className="mt-4" onClick={() => links.openExternal(`${origin}/dashboard/api-keys`)}>
        Get an API key
        <ExternalLink className="size-4" />
      </Button>
      <DreamApiGuide base={origin} />
      <ApiReference base={origin} />
    </>
  );
}

function ApiReference({ base }: { base: string }) {
  const { links } = useDocsPorts();
  return (
    <section className="mt-10" data-testid="api-reference">
      <h3 className="text-base font-semibold">The API</h3>
      <p className="mt-1 text-sm text-muted-foreground">
        Each path follows <code className="font-mono">{base}{API_PATH_PREFIX}</code>. Send your key as <code className="font-mono">Authorization: Bearer YOUR_KEY</code>. When a run cannot start, the answer has an <code className="font-mono">error</code> to read and usually a <code className="font-mono">code</code> your program can check.
      </p>
      <Calls title="Documents and vaults" about="Put your documents in a vault, and keep them up to date." ids={DOCUMENT_CALLS} />
      <p className="mt-2 text-sm text-muted-foreground">
        Comments, sharing, publishing and the rest are in the{" "}
        <button type="button" className="underline underline-offset-2 hover:text-foreground" onClick={() => links.openExternal(`${base}${API_PATH_PREFIX}/openapi.json`)}>
          OpenAPI file
        </button>
        .
      </p>
      <Calls title="Dreams" about="Run a dream over that vault, and read what it found." ids={DREAM_CALLS} />
    </section>
  );
}

/** One group of calls. What each does is its endpoint's own description. */
function Calls({ title, about, ids }: { title: string; about: string; ids: readonly string[] }) {
  const calls = ids.flatMap((id) => DOC_ENDPOINTS.filter((e) => e.id === id));
  return (
    <div className="mt-6" role="group" aria-label={title}>
      <h4 className="text-sm font-semibold">{title}</h4>
      <p className="text-sm text-muted-foreground">{about}</p>
      <ul className="mt-2 divide-y border-y">
        {calls.map((call) => (
          <li key={call.id} className="flex gap-3 py-2">
            <span className="w-14 shrink-0 font-mono text-xs leading-5 text-muted-foreground">{call.method}</span>
            <div className="min-w-0 text-sm text-muted-foreground">
              <p className="font-mono text-xs leading-5 break-words text-foreground">{call.path}</p>
              <p>{call.summary}</p>
              {call.params && (
                <p>
                  Takes <span className="font-mono text-xs">{call.params.map((p) => p.name).join(", ")}</span>
                </p>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
