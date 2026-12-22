"use client";

import { VersionPreview } from "./version-preview";
import { useDocVersions } from "./use-doc-versions";
import { useArchivedVersion } from "./use-archived-version";

/**
 * A past version in the main area, in place of the editor — the same shape the
 * /steps history had, now fed by the CRDT. Restore writes to this panel's own
 * Y.Doc, which is the SAME document, so it reaches the live editor through the
 * CRDT with no callback and no refetch.
 */
export function CrdtVersionPreview({
  docId,
  index,
  canRestore,
  onBack,
}: {
  docId: string;
  index: number;
  canRestore: boolean;
  onBack: () => void;
}) {
  const { diffAt, docJsonAt, restore, archived } = useDocVersions(docId, true);
  // An archived version is not in the Y.Doc: the server reads and restores it.
  const fromArchive = index < archived;
  const server = useArchivedVersion(docId, index, fromArchive);
  return (
    <VersionPreview
      title={"Version " + (index + 1)}
      diff={fromArchive ? server.diff : diffAt(index)}
      docJson={fromArchive ? server.docJson : docJsonAt(index)}
      canRestore={canRestore}
      onBack={onBack}
      onRestore={async () => {
        // Back to the editor, now showing it.
        if (fromArchive ? await server.restore() : restore(index)) onBack();
      }}
    />
  );
}
