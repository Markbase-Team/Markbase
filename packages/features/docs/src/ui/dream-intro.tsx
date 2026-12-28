"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowRight, MoonStar } from "lucide-react";
import { api } from "@markbase/shared/api-client";
import type { DreamCredit, DreamSpending } from "@markbase/shared/docs";
import { Button } from "@markbase/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@markbase/ui/dialog";
import { cn } from "@markbase/ui/utils";
import { offerLine, ONLY_DREAMS_COST, SPENDING_URL } from "./dream-credit";
import { DREAM_OFFER, DREAM_PROMISE, DreamDialog } from "./dream-dialog";
import type { VaultMeta } from "./new-vault-modal";

// The one window that tells people who were here before dreams were that there
// are dreams now, and asks whether they want one. The server says who
// (`introduce`), and remembers the answer for the account, not the device.
// Nothing is spent here: yes opens the Dream window, where they choose the
// vault and start it.

/** Asked once a page: someone who was busy is told the next time they open Markbase. */
let asked = false;

/** A fresh page, for tests. */
export function resetDreamIntroForTests(): void {
  asked = false;
}

const LINES = ["w-9", "w-6", "w-8"];

/** Loose notes on one side, the pages they become on the other. */
function NotesToPages() {
  return (
    <div className="-mx-4 -mt-4 flex h-36 items-center justify-center gap-6 overflow-hidden bg-primary text-primary-foreground" aria-hidden>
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

export function DreamIntro({ ready, vaults, focusedVaultId, onFocus, onFiles }: { /** Nothing else is being asked of them, and what is open is their own. */ ready: boolean; vaults: VaultMeta[]; focusedVaultId: string | null; onFocus: (vaultId: string) => void; onFiles: () => void }) {
  const [offer, setOffer] = useState<{ credit: DreamCredit; choices: VaultMeta[] } | null>(null);
  const [chosen, setChosen] = useState<VaultMeta | null>(null);

  const typed = useRef(false);
  useEffect(() => {
    const note = () => void (typed.current = true);
    window.addEventListener("keydown", note, true);
    return () => window.removeEventListener("keydown", note, true);
  }, []);

  const mine = useRef(vaults);
  mine.current = vaults;
  useEffect(() => {
    if (!ready || asked) return;
    asked = true;
    api.json<DreamSpending>(SPENDING_URL, { cache: "no-store" }).then(
      ({ credit, introduce = [] }) => {
        const choices = mine.current.filter((v) => introduce.includes(v.id));
        // Not over someone who is writing, or over another window.
        if (credit && choices.length > 0 && !typed.current && !document.querySelector("[role=dialog]")) setOffer({ credit, choices });
      },
      // Asked again the next time they open Markbase.
      () => {}
    );
  }, [ready]);

  if (!offer) return null;
  const { credit, choices } = offer;
  const answer = (vault: VaultMeta | null) => {
    void api.json(`${SPENDING_URL}/introduced`, { method: "POST" }).catch(() => {});
    if (vault) pick(vault);
    else setOffer(null);
  };
  const pick = (vault: VaultMeta) => {
    setChosen(vault);
    // Its sidebar is where the pages will be.
    if (vault.id !== focusedVaultId) onFocus(vault.id);
  };
  if (chosen) return <DreamDialog key={chosen.id} vault={chosen} vaults={choices} onVault={pick} onClose={() => setOffer(null)} onFiles={onFiles} />;
  return (
    <Dialog open onOpenChange={(open) => !open && answer(null)}>
      <DialogContent className="gap-5" data-testid="dream-intro">
        <NotesToPages />
        <div className="space-y-2 text-center">
          <DialogTitle className="text-2xl leading-tight font-semibold">
            {DREAM_PROMISE[0]}
            <br />
            {DREAM_PROMISE[1]}
          </DialogTitle>
          <DialogDescription className="mx-auto max-w-sm text-[15px] text-balance">{DREAM_OFFER}</DialogDescription>
        </div>
        <div className="space-y-0.5 text-center text-sm">
          <p className="font-medium">{offerLine(credit)} No card needed.</p>
          <p className="text-muted-foreground">{ONLY_DREAMS_COST}</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="cta" className="flex-1" onClick={() => answer(null)}>
            Not now
          </Button>
          <Button variant="accent" size="cta" className="flex-1" onClick={() => answer(choices.find((v) => v.id === focusedVaultId) ?? choices[0])}>
            <MoonStar />
            Organize my vault
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
