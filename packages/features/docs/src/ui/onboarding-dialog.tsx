"use client";

import { useEffect, useRef, useState } from "react";
import { Bot, FileText, HardDrive, Library } from "lucide-react";
import { docsFunnel } from "../funnels";
import { Button } from "@markbase/ui/button";
import { cn } from "@markbase/ui/utils";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@markbase/ui/dialog";
import { useDocsPorts } from "./ports";
import { CLAUDE_SIGN_IN_HEADER } from "./claude-sign-in";
import { ConnectStep } from "./connect-step";
import { NewVaultForm, newVaultCopy, type VaultMeta } from "./new-vault-modal";
import { MOUNT_VAULT_COPY, MountVaultForm } from "./mount-vault-form";

/**
 * Onboarding: one modal, in steps.
 *
 *   1. A vault — "create" for an account with none; "mount", on a Mac that has
 *      no vault as files yet, to pick one of the account's cloud vaults and a
 *      folder for it.
 *      On the website a new account's vault is made for it ("vault", no dialog).
 *   2. "opener" — on the desktop, opening markdown files with the app: an
 *      offer to become the Mac's default for .md, or, where it already is,
 *      a word that double-clicking one opens it here. Asked until answered,
 *      once per machine; "Not now" is an answer, and Settings has it after.
 *   3. "tour" — what an agent does, tried on the account's first document
 *      (onboarding-tour.tsx). It happens in the page, so this modal is closed.
 *   4. "dream" — what a dream does for the whole vault (dream-intro.tsx), before
 *      the connect step, which takes them out of Markbase. Where there are no
 *      dreams it passes at once.
 *   5. "agents" — the tour's last stop, the agent button that opens the next.
 *   6. "connect" — Connect an agent, shown once to each account (remembered per
 *      account: GET /api/v1/me/profile's connect_modal_seen).
 *
 * Where an agent can run beside the documents (the Mac app), 3 to 6 are one
 * step instead: "ask", the first screen (first-ask.tsx). They say what they are
 * working on and watch the agent write it, which is what the tour told of. An
 * agent signed in on this Mac needs no connecting, and the other steps wait.
 *
 * docs-shell decides which steps a person needs and holds where they are, so
 * the modal survives the empty state turning into the full one when the first
 * vault lands. Every question is asked here, in the window: the desktop app
 * shows no native dialog for any of it.
 *
 * There is no X, and Escape or a click outside does nothing. A vault cannot be
 * put off: a desktop signup on 2026-12-08 pressed "Not now" on that step, which
 * ended the whole onboarding, and was left on an empty screen with no vault and
 * no document. Connecting an agent can ("Later"): it was the step most new
 * accounts stopped at, with documents behind it they could have been using. It
 * is one click away after that, in the agent menu (see requestConnect).
 *
 * The connect step reports what happens to it (shown, an agent pressed) as
 * funnel events, since neither leaves a row of its own: a person who copies a
 * command and never runs it ends with no key.
 */
export type OnboardingStep = "vault" | "create" | "mount" | "tour" | "dream" | "agents" | "connect" | "opener" | "ask";

/** The steps that are not in the modal: the page does them, or the person does them in the page. */
const OUTSIDE: ReadonlySet<OnboardingStep> = new Set(["vault", "tour", "dream", "agents", "ask"]);

export function OnboardingDialog({
  steps,
  index,
  onNext,
  isDesktop,
  afterFirstVault,
  mountChoices,
  onVaultCreated,
  openerStatus = "ask",
}: {
  /** The steps this person gets, in order; empty or null when closed. */
  steps: OnboardingStep[] | null;
  index: number;
  /** The current step is done; go on (or close after the last). */
  onNext: () => void;
  isDesktop: boolean;
  /** The connect step follows a vault made just now (reported as trigger: first_vault). */
  afterFirstVault: boolean;
  /** For "mount": the cloud vaults not on this Mac yet. */
  mountChoices: VaultMeta[];
  /** For "create": the vault exists (its folder may still be mounting). */
  onVaultCreated: (vault: VaultMeta) => void;
  /** For "opener": whether to ask, or to say it is so already. */
  openerStatus?: "ask" | "already";
}) {
  const step = steps?.[index] ?? null;
  const open = step !== null && !OUTSIDE.has(step);
  // Signing in to Claude is a page of the connect step, with a header of its own.
  const [signingIn, setSigningIn] = useState(false);
  // The create step's copy asks "where it lives on your Mac" only where the
  // form below can offer a folder — the same test the form makes (a vaults
  // port), so the title and the form never disagree.
  const { vaults } = useDocsPorts();
  const surface = isDesktop ? "desktop" : "web";

  // connect_modal.show once per time the connect step comes up. React runs an
  // effect twice on mount in development, and a count that doubles there is a
  // count nobody can check locally.
  const reported = useRef(false);
  useEffect(() => {
    if (step !== "connect") {
      reported.current = false;
      return;
    }
    if (reported.current) return;
    reported.current = true;
    docsFunnel.track("connect_modal.show", surface, {
      trigger: afterFirstVault ? "first_vault" : "on_load",
    });
  }, [step, surface, afterFirstVault]);

  const header = (() => {
    switch (step) {
      case "create": {
        const copy = newVaultCopy(vaults !== null, true);
        return { icon: <Library className="size-5" />, ...copy };
      }
      case "mount":
        return { icon: <HardDrive className="size-5" />, ...MOUNT_VAULT_COPY };
      case "connect":
        if (signingIn) return CLAUDE_SIGN_IN_HEADER;
        return {
          icon: <Bot className="size-5" />,
          title: "Do this with your own agent",
          description: "It edits your documents the same way, and you accept or reject.",
        };
      case "opener":
        return { icon: <FileText className="size-5" />, ...OPENER_COPY[openerStatus] };
      default:
        return null;
    }
  })();

  return (
    // Radix asks to close on Escape and on a click outside; the answer is no.
    <Dialog open={open} onOpenChange={() => {}}>
      <DialogContent className={cn(step === "connect" && !signingIn && "sm:max-w-3xl")}>
        {header && (
          <DialogHeader showCloseButton={false}>
            <DialogTitle className="flex items-center gap-2">
              {header.icon}
              {header.title}
            </DialogTitle>
            <DialogDescription>{header.description}</DialogDescription>
          </DialogHeader>
        )}

        {/* Keyed by step, so a step's form always starts clean. */}
        {step === "create" && (
          <NewVaultForm
            key="create"
            isFirstVault
            onCreated={(vault) => {
              onVaultCreated(vault);
              // The vault is the step; its folder mounting carries on behind.
              onNext();
            }}
            onDone={() => {}}
            onCancel={() => {}}
            cancelable={false}
            offerDownload={false}
          />
        )}
        {step === "mount" && (
          <MountVaultForm
            key="mount"
            choices={mountChoices}
            isFirstMount
            onMounted={() => onNext()}
            // Only reached as OK when every vault is here already: nothing to do.
            onCancel={onNext}
            cancelable={false}
          />
        )}
        {step === "connect" && <ConnectStep surface={surface} signingIn={signingIn} onSigningIn={setSigningIn} onDone={onNext} />}
        {step === "opener" && <OpenerStep status={openerStatus} onDone={onNext} />}
      </DialogContent>
    </Dialog>
  );
}

/** What the opener step says, by what there is to say. */
export const OPENER_COPY = {
  ask: {
    title: "Open markdown files with Markbase",
    description: "Make Markbase the default app for .md files on this Mac. A file in a vault opens as its synced document.",
  },
  already: {
    title: "Markdown files open in Markbase",
    description: "Double-click a .md file in Finder and it opens here. A file in a vault opens as its synced document.",
  },
} as const;

/** What to do when macOS would not take the change: the Finder route. */
export const OPENER_FALLBACK =
  "Couldn't change the default app. In Finder, choose Get Info on a .md file, then Open with › Markbase › Change All.";

/** While macOS has not said yet: since 26.4 it asks the person itself. */
export const OPENER_WAITING = "If your Mac asks which app to use, choose Markbase.";

function OpenerStep({ status, onDone }: { status: "ask" | "already"; onDone: () => void }) {
  const { defaultOpener } = useDocsPorts();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The Mac's answer can come after they pressed Not now: it is then nobody's.
  const left = useRef(false);

  function leave() {
    if (left.current) return;
    left.current = true;
    void defaultOpener?.markAnswered().catch(() => {});
    onDone();
  }

  async function accept() {
    if (!defaultOpener) return;
    setBusy(true);
    const ok = await defaultOpener.accept().catch(() => false);
    if (left.current) return;
    setBusy(false);
    if (ok) leave();
    else setError(OPENER_FALLBACK);
  }

  // Done, or told the Finder route after the Mac refused: either way there is
  // nothing left to ask, so Continue.
  if (status === "already" || error) {
    return (
      <>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex justify-end">
          <Button type="button" onClick={leave}>
            {error ? "Continue" : "Done"}
          </Button>
        </div>
      </>
    );
  }
  return (
    <>
      {busy && (
        <p role="status" className="text-sm text-muted-foreground">
          {OPENER_WAITING}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={leave}>
          Not now
        </Button>
        <Button type="button" disabled={busy} onClick={() => void accept()}>
          {busy ? "Waiting for your Mac…" : "Set as default"}
        </Button>
      </div>
    </>
  );
}
