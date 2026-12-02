"use client";

import { ChevronRight, Plug } from "lucide-react";
import { useFlag } from "@markbase/ui/flags";
import { useNavigation } from "@markbase/ui/navigation";
import { isSharedScope } from "./scope";
import type {} from "./routes";

/**
 * The vault's Connections, as a row beside the vault it belongs to. The gear
 * menu has the same item; this is the one people see without looking for it.
 * Nothing for the shared view, which is not a vault, or while the flag is off.
 */
export function ConnectionsRow({ vaultId }: { vaultId: string | null }) {
  const on = useFlag("connections");
  if (!on || !vaultId || isSharedScope(vaultId)) return null;
  return <Row vaultId={vaultId} />;
}

function Row({ vaultId }: { vaultId: string }) {
  const { Link, routes } = useNavigation();
  return (
    <div className="px-2 pt-2">
      <Link
        href={routes.connections(vaultId)}
        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        <Plug className="size-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate">Connections</span>
        <ChevronRight className="size-4 shrink-0" />
      </Link>
    </div>
  );
}
