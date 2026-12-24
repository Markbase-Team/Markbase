// What a vault's trash holds, as the API gives it.

export interface TrashedDoc {
  id: string;
  title: string;
  /** Where it goes back to. Null for one with no path of its own: the top of the vault, or its document. */
  path: string | null;
  deleted_at: string;
  /** For a deleted tab of a document that is still there: that document's title. */
  tab_of: string | null;
}

export interface VaultTrash {
  /** Newest first. */
  docs: TrashedDoc[];
  /** There are older ones that are not listed. */
  more: boolean;
}
