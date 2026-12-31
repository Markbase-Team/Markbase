import { FileText, ListTree } from "lucide-react";
import { INDEX_PATH, inDreamFolder, isTemplate } from "@markbase/shared/docs/knowledge";
import { cn } from "@markbase/ui/utils";

/** The logo of a file the dream wrote: a moon and a star on the brand's lime, the same in light and dark. */
export function DreamLogo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" data-testid="dream-logo" className={cn("shrink-0", className)}>
      <rect x="1" y="1" width="22" height="22" rx="6" className="fill-primary" />
      <g className="fill-primary-foreground">
        <path d="M18.6 14.2A7.4 7.4 0 1 1 9.8 5.4a6 6 0 0 0 8.8 8.8Z" />
        <path d="m16.6 4.2.9 2.3 2.3.9-2.3.9-.9 2.3-.9-2.3-2.3-.9 2.3-.9Z" />
      </g>
    </svg>
  );
}

/** A document's icon in a list: a tree on the vault's index, the dream's logo on any other file it wrote, a page on the rest. */
export function DocIcon({ path, className }: { path: string | null; className?: string }) {
  if (path === INDEX_PATH) return <ListTree aria-hidden="true" data-testid="index-icon" className={cn("shrink-0 text-muted-foreground", className)} />;
  return inDreamFolder(path ?? "") && !isTemplate(path) ? <DreamLogo className={className} /> : <FileText className={cn("shrink-0 text-muted-foreground", className)} />;
}
