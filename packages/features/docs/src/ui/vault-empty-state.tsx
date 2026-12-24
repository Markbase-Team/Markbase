"use client";

import { CloudOff, Library, Loader2, Plus, RotateCw } from "lucide-react";
import { Button } from "@markbase/ui/button";

/**
 * Shown when the vault list couldn't be loaded and this machine has no mounted
 * vault to show instead. NOT the onboarding screen: a server that is down says
 * nothing about whether the user has vaults, and "Create your first vault" would
 * tell someone with a full vault that it's gone.
 */
export function VaultLoadError({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="mx-auto flex min-h-full w-full max-w-xl flex-col items-center justify-center px-6 py-16 text-center">
      <div className="flex size-14 items-center justify-center rounded-2xl border bg-muted">
        <CloudOff className="size-7" />
      </div>
      <h1 className="mt-5 text-2xl font-bold tracking-tight">
        Couldn&apos;t load your vaults
      </h1>
      <p className="mt-2 text-sm text-muted-foreground">
        The server didn&apos;t answer, so we can&apos;t list your vaults right now.
        Nothing has been deleted — your documents are where you left them.
      </p>
      <Button
        type="button"
        onClick={onRetry}
        variant="accent"
        size="xl"
        className="mt-7 rounded-full"
      >
        <RotateCw className="size-4" />
        Try again
      </Button>
    </div>
  );
}

/** While a new account's first vault is made for it: a second or two. */
export function VaultSettingUp() {
  return (
    <div className="flex min-h-full items-center justify-center gap-2 text-sm text-muted-foreground" role="status">
      <Loader2 className="size-4 animate-spin" />
      Setting up your documents…
    </div>
  );
}

/**
 * Shown behind the first-vault dialog when the user has no vaults yet. The
 * dialog opens by itself (DocsShell) — creating and picking a folder are one
 * flow, and the two buttons that used to stand here for them were a choice
 * with no difference. This is what remains if the dialog is dismissed.
 */
export function VaultEmptyState({ onNewVault }: { onNewVault: () => void }) {
  return (
    <div className="mx-auto flex min-h-full w-full max-w-xl flex-col items-center justify-center px-6 py-16 text-center">
      <div className="flex size-14 items-center justify-center rounded-2xl border bg-muted">
        <Library className="size-7" />
      </div>
      <h1 className="mt-5 text-2xl font-bold tracking-tight">
        Create your first vault
      </h1>
      <p className="mt-2 text-sm text-muted-foreground">
        A vault is one local folder for all your docs — <code>CLAUDE.md</code>,{" "}
        <code>AGENTS.md</code>, design docs, team wikis, and any existing
        markdown. We sync files ending in <strong>.md</strong> (plus the images
        they reference); the folder&apos;s other files are left untouched.
      </p>

      <div className="mt-7 flex flex-col gap-3 sm:flex-row">
        <Button
          type="button"
          onClick={onNewVault}
          variant="accent"
          size="xl"
          className="rounded-full"
        >
          <Plus className="size-4" />
          Create your first vault
        </Button>
      </div>
    </div>
  );
}
