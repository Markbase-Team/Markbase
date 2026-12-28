"use client";

import { useState } from "react";
import { ArrowUpRight, FileClock } from "lucide-react";
import type { DocOutOfDate } from "@markbase/shared/docs";
import { Button } from "@markbase/ui/button";

/** Above a document that another one replaced as a whole: why, the way to the other, and for who may, that it still holds. Nothing is written into the document. */
export function OutOfDateBanner({ mark, onOpen, onStillHolds }: { mark: DocOutOfDate; onOpen: (docId: string) => void; onStillHolds: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <div role="note" className="mx-6 mb-4 rounded-lg border bg-muted p-3 text-sm">
      <div className="flex items-center gap-2 font-medium">
        <FileClock className="size-4 shrink-0" aria-hidden="true" />
        This file is out of date
      </div>
      <p className="mt-1 break-words text-muted-foreground">{mark.reason}</p>
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" className="min-w-0 max-w-full" onClick={() => onOpen(mark.other.id)}>
          <span className="truncate">Open {mark.other.title}</span>
          <ArrowUpRight />
        </Button>
        {mark.may_keep && (
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await onStillHolds();
              setBusy(false);
            }}
          >
            It still holds
          </Button>
        )}
      </div>
    </div>
  );
}
