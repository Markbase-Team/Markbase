import { FileText } from "lucide-react";
import { inDreamFolder } from "@markbase/shared/docs/knowledge";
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

/** A document's icon in a list: the dream's logo on a file it wrote, a page on any other. */
export function DocIcon({ path, className }: { path: string | null; className?: string }) {
  return inDreamFolder(path ?? "") ? <DreamLogo className={className} /> : <FileText className={cn("shrink-0 text-muted-foreground", className)} />;
}
