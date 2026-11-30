"use client";

// A vault's connections: the webhooks its owner made for GitHub and Grafana
// OnCall (GET /docs/webhooks?vault=), making or rotating one (POST
// /docs/webhooks, the same call an agent's docs_createWebhook makes), and the
// secret that call answers, kept here only until the dialog closes: the
// server never shows it again.

import { useCallback, useEffect, useState } from "react";
import { api } from "@markbase/shared/api-client";
import type { WebhookSource } from "@markbase/shared/docs";

const BASE = "/api/v1/docs/webhooks";

/** A webhook as the list answers it: no secret. */
export interface Connection {
  id: string;
  source: WebhookSource;
  vault_id: string;
  /** GitHub: "owner/name" as the owner typed it. */
  repository: string | null;
  url: string;
  created_at: string;
  last_received_at: string | null;
}

/** What making or rotating a webhook answers, shown once. */
export interface FreshSecret extends Connection {
  secret: string;
  created: boolean;
  /** The tool's own setup steps. */
  how: string;
}

export interface VaultConnectionsState {
  /** By source; null until the list is in, and for a source with no webhook. */
  connections: Record<WebhookSource, Connection | null>;
  /** The secret the last connect or rotation gave for a source, until the dialog closes. */
  fresh: Partial<Record<WebhookSource, FreshSecret>>;
  loading: boolean;
  /** The source whose call is in flight. */
  busy: WebhookSource | null;
  error: string | null;
  /** Make the webhook (a repository for GitHub), or rotate its secret when it exists. */
  connect: (source: WebhookSource, repository?: string) => Promise<void>;
}

const NONE: Record<WebhookSource, Connection | null> = { github: null, grafana: null };

export function useVaultConnections(vaultId: string | null, enabled: boolean): VaultConnectionsState {
  const [connections, setConnections] = useState<Record<WebhookSource, Connection | null>>(NONE);
  const [fresh, setFresh] = useState<Partial<Record<WebhookSource, FreshSecret>>>({});
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<WebhookSource | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setConnections(NONE);
    setFresh({});
    setError(null);
    if (!vaultId || !enabled) return;
    let live = true;
    setLoading(true);
    api
      .json<{ webhooks: Connection[] }>(`${BASE}?vault=${encodeURIComponent(vaultId)}`, { cache: "no-store" })
      .then((body) => {
        if (!live) return;
        const next = { ...NONE };
        for (const hook of body.webhooks) next[hook.source] = hook;
        setConnections(next);
      })
      .catch((e: Error) => live && setError(e.message || "Couldn't read the vault's connections."))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [vaultId, enabled]);

  const connect = useCallback(
    async (source: WebhookSource, repository?: string): Promise<void> => {
      if (!vaultId) return;
      setBusy(source);
      setError(null);
      try {
        const made = await api.json<FreshSecret>(BASE, {
          method: "POST",
          body: JSON.stringify({ vault_id: vaultId, source, ...(repository === undefined ? {} : { repository }) }),
        });
        setConnections((c) => ({ ...c, [source]: made }));
        setFresh((f) => ({ ...f, [source]: made }));
      } catch (e) {
        setError(e instanceof Error && e.message ? e.message : "Couldn't make the webhook.");
      } finally {
        setBusy(null);
      }
    },
    [vaultId],
  );

  return { connections, fresh, loading, busy, error, connect };
}
