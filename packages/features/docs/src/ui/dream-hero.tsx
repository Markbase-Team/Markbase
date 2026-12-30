"use client";

import type { ReactNode } from "react";
import { ArrowRight } from "lucide-react";
import { DialogDescription, DialogTitle } from "@markbase/ui/dialog";
import { cn } from "@markbase/ui/utils";

// The top of a window that offers a first dream: the one that asks whether they
// want one, and the one that starts it, which opens in its place.

/** Why anyone would want one, wherever it is offered. */
export const DREAM_OFFER = "Dream fixes what\u2019s out of date in your notes, and keeps an index so agents open the right one.";
export const DREAM_PROMISE = ["Write it down.", "Forget about it."] as const;

const LINES = ["w-9", "w-6", "w-8"];

/** Loose notes on one side, the index that leads to them on the other. */
function NotesToIndex() {
  return (
    <div className="-mx-4 -mt-4 flex h-36 shrink-0 items-center justify-center gap-6 overflow-hidden bg-primary text-primary-foreground" aria-hidden>
      <div className="relative h-24 w-32">
        {["top-1 left-0 -rotate-12", "top-0 right-1 rotate-6", "bottom-0 left-9 rotate-3"].map((at) => (
          <div key={at} className={cn("absolute w-14 space-y-1.5 rounded-md bg-white p-2 shadow-md", at)}>
            {LINES.map((w) => (
              <div key={w} className={cn("h-1 rounded-full bg-black/20", w)} />
            ))}
          </div>
        ))}
      </div>
      <ArrowRight className="size-5 shrink-0" />
      <div className="w-32 space-y-2 rounded-lg bg-white p-3 shadow-md">
        {["w-16", "w-20", "w-14", "w-18"].map((w) => (
          <div key={w} className="flex items-center gap-2">
            <div className="size-2.5 shrink-0 rounded-[3px] bg-black/75" />
            <div className={cn("h-1.5 rounded-full bg-black/20", w)} />
          </div>
        ))}
      </div>
    </div>
  );
}

export function DreamHero({ children }: { /** What it does, in a sentence. */ children: ReactNode }) {
  return (
    <>
      <NotesToIndex />
      <div className="space-y-2 text-center">
        <DialogTitle className="text-2xl leading-tight font-semibold">
          {DREAM_PROMISE[0]}
          <br />
          {DREAM_PROMISE[1]}
        </DialogTitle>
        <DialogDescription className="mx-auto max-w-sm text-[15px] text-balance">{children}</DialogDescription>
      </div>
    </>
  );
}
