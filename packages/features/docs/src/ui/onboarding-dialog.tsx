"use client";

import { useEffect, useRef, useState } from "react";
import { Bot, FileText, HardDrive, Library } from "lucide-react";
import { docsFunnel } from "../funnels";
import { Button } from "@markbase/ui/button";
import { ConnectAgents } from "@markbase/ui/connect-agents";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@markbase/ui/dialog";
import { useDocsPorts } from "./ports";
import { NewVaultForm, newVaultCopy, type VaultMeta } from "./new-vault-modal";
import { MOUNT_VAULT_COPY, MountVaultForm } from "./mount-vault-form";

/**
 * Onboarding: one modal, in steps.
 *
 *   1. A vault — "create" for an account with none; "mount", on a Mac that has
 *      no vault as files yet, to pick one of the account's cloud vaults and a
 *      folder for it.
 *   2. "connect" — Connect an agent, shown once to each account (remembered per
 *      account: GET /api/v1/me/profile's connect_modal_seen).
 *   3. "opener" — on the desktop, opening markdown files with the app: an
 *      offer to become the Mac's default for .md, or, where it already is,
 *      a word that double-clicking one opens it here. Once per machine.
 *
 * docs-shell decides which steps a person needs and holds where they are, so
 * the modal survives the empty state turning into the full one when the first
 * vault lands. Every question is asked here, in the window: the desktop app
 * shows no native dialog for any of it.
 *
 * The connect step reports what happens to it — shown, an agent pressed,
 * closed and how — as funnel events, since none of that leaves a row of its
 * own: a person who skips it and one who copies a command and never runs it
 * both end with no key.
 */
export type OnboardingStep = "create" | "mount" | "connect" | "opener";

export function OnboardingDialog({
  steps,
  index,
  onNext,
  onClose,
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
  /** Closed before the end: the X, Escape, or a step's "Not now" on connect. */
  onClose: () => void;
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
  const open = step !== null;
  // The create step's copy asks "where it lives on your Mac" only where the
  // form below can offer a folder — the same test the form makes (a vaults
  // port), so the title and the form never disagree.
  const { vaults } = useDocsPorts();
  const surface = isDesktop ? "desktop" : "web";
  const numbered = (steps?.length ?? 0) > 1;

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

  // "Not now" moves on when a step follows (the opener step, on the desktop);
  // the X ends the onboarding wherever it is.
  const hasNext = steps !== null && index + 1 < steps.length;
  function closeConnect(via: "not_now" | "closed") {
    docsFunnel.track("connect_modal.dismiss", surface, { via });
    if (via === "not_now" && hasNext) onNext();
    else onClose();
  }

  const header = (() => {
    switch (step) {
      case "create": {
        const copy = newVaultCopy(vaults !== null, true);
        return { icon: <Library className="size-5" />, ...copy };
      }
      case "mount":
        return { icon: <HardDrive className="size-5" />, ...MOUNT_VAULT_COPY };
      case "connect":
        return {
          icon: <Bot className="size-5" />,
          title: "Connect an agent",
          description: "Let your agent read and edit your documents.",
        };
      case "opener":
        return { icon: <FileText className="size-5" />, ...OPENER_COPY[openerStatus] };
      default:
        return null;
    }
  })();

  return (
    <Dialog
      open={open}
      // Only ever called to close (the X, Escape): there is no trigger to open it.
      onOpenChange={() => {
        if (step === "connect") closeConnect("closed");
        else onClose();
      }}
    >
      <DialogContent>
        {header && (
          <DialogHeader>
            {numbered && (
              <p className="text-xs font-medium text-muted-foreground">
                Step {index + 1} of {steps?.length}
              </p>
            )}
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
            onCancel={onClose}
            cancelLabel="Not now"
          />
        )}
        {step === "mount" && (
          <MountVaultForm
            key="mount"
            choices={mountChoices}
            isFirstMount
            onMounted={() => onNext()}
            onCancel={onNext}
            cancelLabel="Not now"
          />
        )}
        {step === "connect" && <ConnectStep surface={surface} isDesktop={isDesktop} onClose={closeConnect} />}
        {step === "opener" && <OpenerStep status={openerStatus} onDone={onNext} onNotNow={onClose} />}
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

function OpenerStep({
  status,
  onDone,
  onNotNow,
}: {
  status: "ask" | "already";
  onDone: () => void;
  onNotNow: () => void;
}) {
  const { defaultOpener } = useDocsPorts();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function accept() {
    if (!defaultOpener) return;
    setBusy(true);
    setError(null);
    const ok = await defaultOpener.accept().catch(() => false);
    setBusy(false);
    if (ok) onDone();
    else setError(OPENER_FALLBACK);
  }

  if (status === "already") {
    return (
      <div className="flex justify-end">
        <Button type="button" onClick={onDone}>
          Done
        </Button>
      </div>
    );
  }
  return (
    <>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onNotNow}>
          Not now
        </Button>
        <Button type="button" disabled={busy} onClick={() => void accept()}>
          Set as default
        </Button>
      </div>
    </>
  );
}

function ConnectStep({
  surface,
  isDesktop,
  onClose,
}: {
  surface: "web" | "desktop";
  isDesktop: boolean;
  onClose: (via: "not_now") => void;
}) {
  const origin = useSiteOrigin();
  const { links } = useDocsPorts();
  return (
    <>
      {/* The address is the instance's own: the hosted MCP server is served by
          the Markbase these vaults live on — not markbase://app on desktop. */}
      {origin && (
        <ConnectAgents
          mcpUrl={`${origin}/mcp`}
          footer={false}
          // On desktop the page cannot follow cursor:// or vscode: itself; the
          // app hands those install links to macOS.
          openLink={isDesktop ? links.openExternal : undefined}
          onAction={(agent) => docsFunnel.track("connect_modal.click", surface, { agent })}
        />
      )}
      <div className="flex justify-end">
        <Button type="button" variant="ghost" onClick={() => onClose("not_now")}>
          Not now
        </Button>
      </div>
    </>
  );
}

/** The Markbase these documents live on: the page's origin in a browser, the
 *  instance the app talks to on desktop (see LinksPort.siteOrigin). */
function useSiteOrigin(): string | null {
  const { links } = useDocsPorts();
  const [origin, setOrigin] = useState<string | null>(null);
  useEffect(() => {
    if (!links.siteOrigin) {
      setOrigin(window.location.origin);
      return;
    }
    let live = true;
    links.siteOrigin().then(
      (o) => live && setOrigin(o.replace(/\/+$/, "")),
      () => live && setOrigin(null)
    );
    return () => {
      live = false;
    };
  }, [links]);
  return origin;
}
