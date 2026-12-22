"use client";

import { api } from "@markbase/shared/api-client";
import { useState } from "react";
import { MAC_DOWNLOAD_URL } from "@markbase/shared/downloads";
import { reportMacDownload } from "@markbase/shared/analytics/ga";
import { FolderInput, Library, Loader2 } from "lucide-react";
import { DownloadButton } from "@markbase/ui/download-button";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@markbase/ui/dialog";
import { Button } from "@markbase/ui/button";
import { Input } from "@markbase/ui/input";
import { Label } from "@markbase/ui/label";
import { useDocsPorts } from "./ports";
import { useEmbedMode } from "./embed-mode";
import { sanitizePathSegment } from "@markbase/shared/shared-vault";

export type VaultMeta = { id: string; name: string };

/**
 * Create a vault. A vault is a cloud row (name + owner); its LOCAL folder is
 * per-machine, so "where it lives" is a desktop-only step — the web can't pick a
 * filesystem path. On desktop we pre-fill the first vault's folder as
 * `~/Markbase`; on web we just take the name and tell the user to mount it in the
 * desktop app.
 *
 * The web path creates the vault for real — the same `POST /api/v1/vaults` the
 * desktop calls, which seeds the Welcome document into an account's first vault.
 * This used to be refused in a browser ("a vault is a folder that syncs, and
 * the web has no folder"), which made the Mac download the only way out of the
 * empty state. A self-hosted Markbase is used from the browser by people who
 * will never install the app, and the data model never needed the folder: the
 * row is the vault, documents live in it, and mounting is a registry entry the
 * desktop app's Vaults menu or `markbase vault mount` adds to an EXISTING vault,
 * on whichever machine, whenever. So the rule now: the name makes the vault;
 * the folder is a secondary, per-machine step, said as such and never the gate.
 */
export function NewVaultModal({
  open,
  onOpenChange,
  onCreated,
  isFirstVault,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (vault: VaultMeta) => void;
  /** The very first vault defaults its local folder to ~/Markbase (desktop). */
  isFirstVault: boolean;
}) {
  const { vaults } = useDocsPorts();
  const copy = newVaultCopy(vaults !== null, isFirstVault);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Library className="size-5" />
            {copy.title}
          </DialogTitle>
          <DialogDescription>{copy.description}</DialogDescription>
        </DialogHeader>
        {/* Mounted only while open, so every opening starts from a clean form:
            never the last attempt's name or error. */}
        {open && (
          <NewVaultForm
            isFirstVault={isFirstVault}
            onCreated={onCreated}
            onDone={() => onOpenChange(false)}
            onCancel={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** What the vault dialog says, for the standalone dialog and the onboarding step alike. */
export function newVaultCopy(isDesktop: boolean, isFirstVault: boolean): { title: string; description: string } {
  // One line that says what to do (see the copy rule: short, no dashes).
  return {
    title: isFirstVault ? "Create your first vault" : "New vault",
    description: isDesktop ? "Name it and choose where it lives on your Mac." : "Give it a name.",
  };
}

/**
 * The vault's name and (on desktop) its folder, and Create. Shared by the "New
 * vault" dialog and the onboarding modal's first step, which put their own
 * header above it.
 */
export function NewVaultForm({
  isFirstVault,
  onCreated,
  onDone,
  onCancel,
  cancelable = true,
  offerDownload = true,
}: {
  isFirstVault: boolean;
  /** The vault exists. Called before its folder is mounted, which is best effort. */
  onCreated: (vault: VaultMeta) => void;
  /** Created, and mounted where there is a folder to mount. */
  onDone: () => void;
  onCancel: () => void;
  /** False in onboarding, where the vault cannot be skipped: no Cancel button. */
  cancelable?: boolean;
  /** False in onboarding: a new account is not sent off to download the Mac app. */
  offerDownload?: boolean;
}) {
  // Only a host with a vaults port can give the vault a folder — so "is this
  // the desktop" is "is there a vaults port". A browser creates the vault and
  // leaves the folder to the desktop app.
  // Inside an AI app's card (./embed-mode): no desktop download prompts.
  const embed = useEmbedMode();
  const download = offerDownload && !embed;
  const { vaults } = useDocsPorts();
  const isDesktop = vaults !== null;
  // The first vault arrives named, so the folder row can show where it goes
  // (~/Markbase/First Vault) and Create works at once; the text is selected on
  // focus, so typing replaces it. Later vaults start blank — a person with one
  // vault knows what the next one is for.
  const FIRST_VAULT_NAME = "First Vault";
  const [name, setName] = useState(isFirstVault ? FIRST_VAULT_NAME : "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A folder picked BEFORE the vault exists. The mount API needs a vault id, which
  // only exists after Create — so the path is held here and handed over after.
  const [folder, setFolder] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    setError(null);
    // On desktop, settle the folder BEFORE the vault exists. The one picked,
    // or the default ~/Markbase/<name>, may already belong to another vault on
    // this Mac — the default one too, when a vault of the same name was
    // mounted here by another account — and a refusal after Create would
    // leave a vault that was told "no". Refused: say why and open the picker;
    // nothing is created until a folder is settled or the picker is dismissed.
    let dir = folder ?? undefined;
    if (vaults) {
      const check = await vaults.checkFolder(trimmed, dir);
      if (check.refused) {
        setError(check.refused);
        const picked = await vaults.chooseFolder(trimmed, isFirstVault);
        if (!picked.dir) {
          setSaving(false);
          return;
        }
        dir = picked.dir;
        setFolder(picked.dir);
        setError(null);
      } else {
        dir = check.dir;
      }
    }
    try {
      const res = await api.request("/api/v1/vaults", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: trimmed }),
      });
      const data: { vault?: VaultMeta; error?: string } = await res.json();
      if (!res.ok || !data.vault) {
        setError(data.error ?? "Couldn't create the vault.");
        return;
      }
      onCreated(data.vault);
      if (vaults) {
        // On desktop, mount the new vault to a local folder now. Best effort: the
        // native picker owns its own errors/cancel, and the vault already exists in
        // the cloud regardless — it can be mounted later from the Vaults menu.
        try {
          await vaults.mount(data.vault.id, data.vault.name, isFirstVault, dir);
        } catch {
          // Mount is optional; never block the created vault on it.
        }
      } else {
        // The created state, in a browser. The shell swaps this dialog for the
        // full one the moment the first vault lands (the empty state is its own
        // tree), so a "created" view inside the dialog would not survive to be
        // seen. A toast does, and it carries the one thing worth saying after
        // Create here: the folder is the desktop app's step, with the link —
        // secondary, after the vault exists, not before it.
        // Inside an AI app's card (./embed-mode) the vault is announced without
        // the desktop download: that is the app's business, not the card's.
        toast.success(
          `"${data.vault.name}" is ready`,
          !download
            ? undefined
            : {
                action: {
                  label: "Download for Mac",
                  onClick: () => {
                    reportMacDownload(MAC_DOWNLOAD_URL, "Download for Mac");
                    window.open(MAC_DOWNLOAD_URL, "_blank", "noopener");
                  },
                },
              }
        );
      }
      onDone();
    } catch {
      setError("Couldn't create the vault.");
    } finally {
      setSaving(false);
    }
  }

  /**
   * Open the native folder picker now, rather than after Create.
   *
   * The row below LOOKS like a chooser — dashed border, folder icon — so clicking
   * it has to open one. It used to be inert text, and the picker only appeared
   * after Create, which reads as "nothing happened".
   *
   */
  async function pickFolder() {
    // Only reachable on desktop, where the folder row is drawn.
    if (!vaults) return;
    const picked = await vaults.chooseFolder(name.trim(), isFirstVault);
    if (picked.dir) {
      setFolder(picked.dir);
      setError(null);
    } else if (picked.refused) {
      // Nothing is kept: Create goes to the default folder unless another one
      // is picked.
      setFolder(null);
      setError(`${picked.refused} Pick another, or leave it to the default.`);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4 pt-1">
      <div className="space-y-1.5">
        <Label htmlFor="vault-name">Name</Label>
        <Input
          id="vault-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onFocus={(e) => e.currentTarget.select()}
          placeholder="Work, Personal, Team wiki…"
          autoFocus
        />
      </div>

      {isDesktop ? (
        <div className="space-y-1.5">
          <Label>Local folder</Label>
          <button
            type="button"
            onClick={() => void pickFolder()}
            className="flex w-full items-center gap-2 rounded-lg border border-dashed px-3 py-2.5 text-left text-sm text-muted-foreground transition hover:border-solid hover:text-foreground"
          >
            <FolderInput className="size-4 shrink-0" />
            <span className="min-w-0 flex-1 truncate">
              {/* The folder Create will use unless another is picked: one of
                  its own inside ~/Markbase, named after the vault, shown as
                  the real path so Create plainly means "there". */}
              {folder ?? `~/Markbase/${name.trim() ? sanitizePathSegment(name.trim()) : "<name>"}`}
            </span>
            <span className="shrink-0 text-xs">Change</span>
          </button>
        </div>
      ) : (
        // A browser has no folder to offer: the vault is made either way, and
        // the Mac app adds the folder. Just the download, never a gate.
        download && <DownloadButton size="sm" className="flex w-fit" />
      )}

      {error && (
        <div className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </div>
      )}

      <div className="flex justify-end gap-2 pt-1">
        {cancelable && (
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button type="submit" disabled={saving || !name.trim()}>
          {saving && <Loader2 className="size-4 animate-spin" />}
          Create vault
        </Button>
      </div>
    </form>
  );
}
