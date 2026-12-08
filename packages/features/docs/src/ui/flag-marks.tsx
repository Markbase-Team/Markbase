import { FLAG_LABELS, type FlagKind } from "@markbase/shared/docs";
import { cn } from "@markbase/ui/utils";

// The small marks that say a document is flagged, wherever a document is
// named: a tree row, the flagged list, a tab. One square per kind, the same
// three looks as the badges in the Flags panel, told apart by fill and border
// and not by hue alone.

const MARK: Record<FlagKind, string> = {
  conflict: "border-zinc-900 bg-[#e5ff6e]",
  outdated: "border-foreground bg-foreground",
  unchecked: "border-dashed border-foreground bg-transparent",
};

export function FlagMarks({ kinds, className }: { kinds: readonly FlagKind[]; className?: string }) {
  if (kinds.length === 0) return null;
  const label = kinds.map((k) => FLAG_LABELS[k]).join(", ");
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-0.5", className)} role="img" aria-label={`Flagged: ${label}`} title={label}>
      {kinds.map((kind) => (
        <span key={kind} className={cn("size-2 rounded-[2px] border", MARK[kind])} />
      ))}
    </span>
  );
}
