"use client";

import { useState } from "react";
import { toast } from "sonner";
import type { ConnectOption } from "@markbase/shared/connect-links";
import { disconnectAgent } from "@markbase/ui/agents";
import { Button } from "@markbase/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@markbase/ui/dialog";

/**
 * A connected agent's Disconnect, on its row in the Connections tab. It asks
 * first, since the agent's keys stop working at once; the row turns back into
 * Connect when the list comes back without it.
 */
export function DisconnectAgent({ option, maybeGrokBot = false }: { option: ConnectOption; /** Its sign-in may be Grok Bot's, which uses Cursor's name. */ maybeGrokBot?: boolean }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);

  async function disconnect() {
    setBusy(true);
    try {
      await disconnectAgent(option.id);
      setAsking(false);
      toast.success(`${option.name} disconnected.`);
    } catch {
      toast.error(`Couldn't disconnect ${option.name}. Try again.`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button type="button" variant="outline" size="sm" className="shrink-0" onClick={() => setAsking(true)} aria-label={`Disconnect ${option.name}`}>
        Disconnect
      </Button>
      {asking && (
        <Dialog open onOpenChange={(open) => !open && !busy && setAsking(false)}>
          <DialogContent data-testid={`disconnect-${option.id}`}>
            <DialogHeader className="border-b-0 pb-0">
              <DialogTitle>Disconnect {option.name}?</DialogTitle>
              <DialogDescription>It loses access to your documents right away. You can connect it again anytime.{maybeGrokBot && " Grok Bot signs in under this name too, so this may disconnect Grok Bot."}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAsking(false)} disabled={busy}>
                Cancel
              </Button>
              <Button type="button" variant="destructive" onClick={() => void disconnect()} disabled={busy}>
                Disconnect
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
