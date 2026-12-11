"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, FolderInput, HardDrive, Loader2 } from "lucide-react";
import { Button } from "@markbase/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@markbase/ui/dialog";
import { Label } from "@markbase/ui/label";
import { cn } from "@markbase/ui/utils";
import { ADOPT_CONFIRM_AT, useDocsPorts, type FolderCheck } from "./ports";
import type { VaultMeta } from "./new-vault-modal";

/**
 * Keep an existing cloud vault as files on this Mac: which vault, which
 * folder, and — for a folder that already holds many markdown files — a plain
 * "yes, sync them all". Everything is asked here, in the window; the app shows
 * no dialog of its own (the operating system's folder picker aside, which is
 * the only way to point at a folder).
 *
 * Used by the onboarding modal's first step on a Mac that has no vault yet,
 * by the vault switcher's Mount action, and by the app menu's "Mount a Vault…".
 * Desktop only: without a vaults port there is no folder to mount to.
 */
export function MountVaultForm({
  choices,
  isFirstMount,
  onMounted,
  onCancel,
  cancelable = true,
}: {
  /** The vaults that could be put here — not already mounted on this Mac. */
  choices: VaultMeta[];
  /** No vault is on this Mac yet: the folder starts in ~/Markbase. */
  isFirstMount: boolean;
  onMounted: (vault: VaultMeta, dir: string) => void;
  /** Cancel, or OK when every vault is already here. */
  onCancel: () => void;
  /** False in onboarding, where the step cannot be skipped: no Cancel button. */
  cancelable?: boolean;
}) {
  const { vaults } = useDocsPorts();
  const [selectedId, setSelectedId] = useState<string | null>(choices[0]?.id ?? null);
  const selected = choices.find((c) => c.id === selectedId) ?? null;
  // A folder picked with the system picker; null means the default for the vault.
  const [folder, setFolder] = useState<string | null>(null);
  const [check, setCheck] = useState<FolderCheck | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Where it would go, whether it may, and how much is there — asked again
  // whenever the vault or the folder changes, so the button always says what
  // pressing it will do.
  useEffect(() => {
    if (!vaults || !selected) return;
    let live = true;
    setCheck(null);
    vaults.checkFolder(selected.name, folder ?? undefined, selected.id).then(
      (c) => live && setCheck(c),
      () => live && setCheck({ refused: "Couldn't check that folder." })
    );
    return () => {
      live = false;
    };
  }, [vaults, selected, folder]);

  if (!vaults) return null;

  if (choices.length === 0) {
    return (
      <div className="space-y-4 pt-1">
        <p className="text-sm text-muted-foreground">
          Every vault is already on this Mac.
        </p>
        <div className="flex justify-end">
          <Button type="button" onClick={onCancel}>
            OK
          </Button>
        </div>
      </div>
    );
  }

  const count = check?.markdown ?? 0;
  const many = count > ADOPT_CONFIRM_AT ? count : 0;

  // Below the port check, so `vaults` is known here.
  const port = vaults;

  const pickFolder = async (): Promise<void> => {
    // The vault picked may have left the choices (the list changed under it).
    if (!selected) return;
    const picked = await port.chooseFolder(selected.name, isFirstMount);
    if (picked.dir) {
      setFolder(picked.dir);
      setError(null);
    } else if (picked.refused) {
      setFolder(null);
      setError(`${picked.refused} Pick another, or leave it to the default.`);
    }
  };

  const submit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!selected || !check?.dir || check.refused || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await port.mount(selected.id, selected.name, isFirstMount, check.dir, many > 0);
      if (res.canceled) return;
      if (!res.ok) {
        setError(res.error ?? `Couldn't put "${selected.name}" on this Mac.`);
        return;
      }
      onMounted(selected, res.dir ?? check.dir);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Couldn't put "${selected.name}" on this Mac.`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4 pt-1">
      {choices.length > 1 && (
        <div className="space-y-1.5">
          <Label>Vault</Label>
          <div role="radiogroup" className="space-y-1.5">
            {choices.map((c) => (
              <button
                key={c.id}
                type="button"
                role="radio"
                aria-checked={c.id === selectedId}
                onClick={() => {
                  setSelectedId(c.id);
                  setFolder(null);
                  setError(null);
                }}
                className={cn(
                  "flex w-full items-center gap-2 rounded-lg border px-3 py-2.5 text-left text-sm transition",
                  c.id === selectedId ? "border-foreground" : "text-muted-foreground hover:text-foreground"
                )}
              >
                <HardDrive className="size-4 shrink-0" />
                <span className="min-w-0 flex-1 truncate">{c.name}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="space-y-1.5">
        <Label>Folder</Label>
        <button
          type="button"
          onClick={() => void pickFolder()}
          className="flex w-full items-center gap-2 rounded-lg border border-dashed px-3 py-2.5 text-left text-sm text-muted-foreground transition hover:border-solid hover:text-foreground"
        >
          <FolderInput className="size-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">
            {check?.dir ? tildePath(check.dir) : "Choose a folder"}
          </span>
          <span className="shrink-0 text-xs">Change</span>
        </button>
      </div>

      {many > 0 && !check?.refused && (
        <div className="flex gap-2 rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-400">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <span>
            This folder has {many} markdown files. All of them will upload to &ldquo;{selected?.name}&rdquo;.
          </span>
        </div>
      )}

      {(error ?? check?.refused) && (
        <div className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{error ?? check?.refused}</div>
      )}

      <div className="flex justify-end gap-2 pt-1">
        {cancelable && (
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button type="submit" disabled={busy || !check?.dir || Boolean(check.refused)}>
          {(busy || !check) && <Loader2 className="size-4 animate-spin" />}
          {many > 0 ? `Sync all ${many} files` : "Sync to this Mac"}
        </Button>
      </div>
    </form>
  );
}

/** What the vault step says, here and in the onboarding modal. */
export const MOUNT_VAULT_COPY = {
  title: "Keep your documents as files on this Mac",
  description: "Pick a vault and a folder. Its documents sync there as .md files.",
};

/** The vault picker on its own: the switcher's Mount and the menu's "Mount a Vault…". */
export function MountVaultDialog({
  open,
  onOpenChange,
  choices,
  isFirstMount,
  onMounted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  choices: VaultMeta[];
  isFirstMount: boolean;
  onMounted?: (vault: VaultMeta, dir: string) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <HardDrive className="size-5" />
            {choices.length === 1 ? `Keep “${choices[0].name}” as files on this Mac` : MOUNT_VAULT_COPY.title}
          </DialogTitle>
          <DialogDescription>{MOUNT_VAULT_COPY.description}</DialogDescription>
        </DialogHeader>
        {open && (
          <MountVaultForm
            choices={choices}
            isFirstMount={isFirstMount}
            onMounted={(v, dir) => {
              onMounted?.(v, dir);
              onOpenChange(false);
            }}
            onCancel={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** /Users/<name>/x → ~/x, the way a Mac person reads their own folders. */
function tildePath(dir: string): string {
  return dir.replace(/^\/Users\/[^/]+(?=\/|$)/, "~");
}
