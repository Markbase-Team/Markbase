"use client";

import { Plug } from "lucide-react";
import type { JSONValue, WebhookConnection, WebhookSource } from "@markbase/shared/docs";
import { useFlags } from "@markbase/ui/flags";
import { useNavigation } from "@markbase/ui/navigation";
import type {} from "./routes";
import { useVaultConnections } from "./use-vault-connections";

// Under the Properties: a document that names a service or the files it covers
// is waiting for events its vault has no connection to bring. Said where the
// property is set, with the way to the Connections page, because that is when
// connecting the tool is worth doing. Only the vault's owner can read its
// connections, so only the owner sees this.

/** What a property needs, and what to say when it lacks it. */
const NEEDS: { field: string; source: WebhookSource; tool: string; then: string }[] = [
  { field: "covers", source: "github", tool: "GitHub", then: "to see changes to these files." },
  { field: "service", source: "grafana", tool: "Grafana OnCall", then: "to see this service's incidents." },
];

function isSet(value: JSONValue | undefined): boolean {
  if (Array.isArray(value)) return value.length > 0;
  return typeof value === "string" && value.trim() !== "";
}

/** The tools these properties wait for that the vault has not connected. */
export function missingTools(
  data: Record<string, JSONValue>,
  connections: Record<WebhookSource, WebhookConnection | null>,
): typeof NEEDS {
  return NEEDS.filter((n) => isSet(data[n.field]) && connections[n.source] === null);
}

export function ConnectHint({ vaultId, data }: { vaultId: string | null | undefined; data: Record<string, JSONValue> }) {
  // The hint is about webhooks, which sit behind `runbooks`, and leads to the
  // Connections tab, which sits behind `connections`: both have to be on.
  const flags = useFlags();
  const on = flags.includes("connections") && flags.includes("runbooks");
  const wanted = NEEDS.some((n) => isSet(data[n.field]));
  if (!on || !wanted || !vaultId) return null;
  return <Hints vaultId={vaultId} data={data} />;
}

function Hints({ vaultId, data }: { vaultId: string; data: Record<string, JSONValue> }) {
  const { Link, routes } = useNavigation();
  const { connections, ready } = useVaultConnections(vaultId, true);
  if (!ready) return null;
  const missing = missingTools(data, connections);
  if (missing.length === 0) return null;
  return (
    <div className="ml-6 space-y-1 border-t border-dashed pt-2.5" data-testid="connect-hint">
      {missing.map((n) => (
        <p key={n.source} className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Plug className="size-3.5 shrink-0" />
          <span>
            <Link href={routes.connections(vaultId)} className="font-medium text-foreground underline underline-offset-2">
              Connect {n.tool}
            </Link>{" "}
            {n.then}
          </span>
        </p>
      ))}
    </div>
  );
}
