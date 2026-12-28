import { normalizeInstanceUrl } from "./instance";

// Where a document opens. One definition, because every surface answers to it:
// the website and the desktop app route on this path, the /open page and the
// app's open link go to it, and the API puts the full link on every document
// it gives an agent, so an agent never has to work one out from an id.

/** The documents surface; a document is one segment under it. */
export const DOCUMENTS_PATH = "/dashboard/documents";

/** Stands where a vault's id would, for documents other people shared with you. */
export const SHARED_SCOPE = "shared";

/** A document's path in the app (or the list's, with no document), focused on a vault when one is named. */
export function documentPath(docId: string | null, vault: string | null = null): string {
  const path = docId ? `${DOCUMENTS_PATH}/${encodeURIComponent(docId)}` : DOCUMENTS_PATH;
  return vault ? `${path}?vault=${encodeURIComponent(vault)}` : path;
}

/** The document a path names, or null when it names none: the way back from `documentPath`. */
export function documentIdFromPath(path: string): string | null {
  const parts = path.split("/").filter(Boolean);
  return `/${parts[0]}/${parts[1]}` === DOCUMENTS_PATH && parts[2] ? parts[2] : null;
}

/** The full link to a document on an instance. It opens for whoever has access to the document, and nobody else. */
export function documentUrl(appUrl: string, docId: string, vault: string | null = null): string {
  return `${normalizeInstanceUrl(appUrl)}${documentPath(docId, vault)}`;
}

/** The document a full link opens on this instance, or null for any other address: the way back from `documentUrl`. */
export function documentIdFromUrl(url: string, appUrl: string): string | null {
  try {
    const { origin, pathname } = new URL(url);
    return origin === normalizeInstanceUrl(appUrl) ? documentIdFromPath(pathname) : null;
  } catch {
    return null;
  }
}

/** The path an invite to a vault opens at. */
export const vaultInvitePath = (token: string): string => `/v/${encodeURIComponent(token)}`;

/** The full link of an invite to a vault. */
export function inviteUrl(appUrl: string, token: string): string {
  return `${normalizeInstanceUrl(appUrl)}${vaultInvitePath(token)}`;
}
