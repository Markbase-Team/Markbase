"use client";

import { FileArchive, FilePlus, FolderOpen } from "lucide-react";
import type { ImportSource } from "@markbase/shared/docs/import-notes";
import { Label } from "@markbase/ui/label";

/** Where a new vault's notes come from: nothing, an Obsidian vault, or a Notion export. */
export type VaultStart = "empty" | ImportSource;

const CHOICES: { id: VaultStart; label: string; icon: typeof FilePlus }[] = [
  { id: "empty", label: "Empty", icon: FilePlus },
  { id: "obsidian", label: "Obsidian", icon: FolderOpen },
  { id: "notion", label: "Notion", icon: FileArchive },
];

/** What to do after picking each source, in one line. */
export const IMPORT_HINT: Record<ImportSource, { web: string; desktop: string }> = {
  obsidian: {
    web: "Pick your Obsidian vault folder. Its notes are copied in.",
    desktop: "Pick your Obsidian vault folder. It stays where it is and syncs both ways.",
  },
  notion: {
    web: "In Notion, choose Export, then Markdown & CSV, and pick the zip.",
    desktop: "In Notion, choose Export, then Markdown & CSV, and pick the zip.",
  },
};

/** Said when the folder picked syncs with iCloud: keep one Mac syncing it, or a stale copy can undo an edit. */
export const ICLOUD_NOTE = "This folder syncs with iCloud. Keep Markbase syncing it on one Mac only.";

/** Is this folder inside iCloud Drive (Obsidian's iCloud vaults live there too)? */
export function isICloudFolder(dir: string): boolean {
  return dir.includes("/Library/Mobile Documents/");
}

/**
 * The "Start from" choice and, for an import, the button that picks what to
 * import. Controlled: the form owns the choice and what was picked.
 */
export function ImportSourcePicker({
  start,
  onStart,
  isDesktop,
  picked,
  onPick,
}: {
  start: VaultStart;
  onStart: (start: VaultStart) => void;
  isDesktop: boolean;
  /** What was picked, in words ("12 notes from Work"), or null before a pick. */
  picked: string | null;
  /** Open the picker for the current source. */
  onPick: () => void;
}) {
  return (
    <div className="space-y-1.5">
      <Label>Start from</Label>
      <div role="radiogroup" aria-label="Start from" className="grid grid-cols-3 gap-2">
        {CHOICES.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={start === id}
            onClick={() => onStart(id)}
            className={`flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-sm transition ${
              start === id ? "border-foreground font-medium" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Icon className="size-4" />
            {label}
          </button>
        ))}
      </div>
      {start !== "empty" && (
        <div className="space-y-1.5 pt-1">
          <p className="text-xs text-muted-foreground">{IMPORT_HINT[start][isDesktop ? "desktop" : "web"]}</p>
          <button
            type="button"
            onClick={onPick}
            className="flex w-full items-center gap-2 rounded-lg border border-dashed px-3 py-2.5 text-left text-sm text-muted-foreground transition hover:border-solid hover:text-foreground"
          >
            {start === "notion" ? <FileArchive className="size-4 shrink-0" /> : <FolderOpen className="size-4 shrink-0" />}
            <span className="min-w-0 flex-1 truncate">{picked ?? (start === "notion" ? "Choose the export zip" : "Choose the vault folder")}</span>
            {picked && <span className="shrink-0 text-xs">Change</span>}
          </button>
        </div>
      )}
    </div>
  );
}
