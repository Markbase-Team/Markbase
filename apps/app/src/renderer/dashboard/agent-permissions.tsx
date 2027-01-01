import { useState } from "react";
import { AgentPermissionsDialog } from "@markbase/docs/ui/agent-permissions";
import type { AgentPermissionsPort } from "@markbase/docs/ui/ports";
import { Button } from "@markbase/ui/button";

/** Settings › Agent permissions: the same page the agent panel opens. */
export function AgentPermissions({ permissions }: { permissions: AgentPermissionsPort }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold">Agent permissions</h3>
      <p className="text-sm text-muted-foreground">Choose what Claude, Codex and Grok can reach on this Mac.</p>
      <Button variant="outline" onClick={() => setOpen(true)} className="w-full justify-start">
        Review permissions
      </Button>
      <AgentPermissionsDialog port={permissions} agent="claude" open={open} onOpenChange={setOpen} />
    </section>
  );
}
