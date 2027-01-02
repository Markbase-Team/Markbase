import { useCallback, useState } from "react";
import { toast } from "sonner";
import { importOfficeFile, type Imported } from "./import-office";
import { toastNotice, toastRefusal } from "./limit-toast";

/** Import the files a person picked or dropped, one after another, saying how far it has got. `onImported` is told of each. */
export function useOfficeImport(vaultId: string | null, onImported: (doc: Imported["doc"]) => void) {
  const [importing, setImporting] = useState(false);
  const importFiles = useCallback(
    async (files: readonly File[]) => {
      if (!vaultId || importing || files.length === 0) return;
      setImporting(true);
      const progress = toast.loading(`Importing ${files[0].name}…`);
      let made = 0;
      try {
        for (const [i, file] of files.entries()) {
          toast.loading(files.length === 1 ? `Importing ${file.name}…` : `Importing ${file.name} (${i + 1} of ${files.length})…`, { id: progress });
          try {
            const { doc, left, notices } = await importOfficeFile(vaultId, file);
            made++;
            toastNotice("documents", notices.documents);
            toastNotice("storage", notices.storage);
            for (const line of left) toast(line, { duration: 12_000 });
            onImported(doc);
          } catch (e) {
            toastRefusal(e instanceof Error && e.message ? e.message : `Couldn't import ${file.name}. Try again.`);
          }
        }
      } finally {
        if (made > 0) toast.success(made === 1 && files.length === 1 ? `Imported ${files[0].name}` : `Imported ${made} of ${files.length} files`, { id: progress });
        else toast.dismiss(progress);
        setImporting(false);
      }
    },
    [vaultId, importing, onImported]
  );
  return { importing, importFiles };
}
