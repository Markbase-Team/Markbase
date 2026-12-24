import { cn } from "./utils"

/** A person as a circle with their initial. Decoration: their name is always beside it. */
function Avatar({ name, className }: { name: string; className?: string }) {
  return (
    <span
      data-slot="avatar"
      aria-hidden="true"
      className={cn(
        "inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium text-muted-foreground uppercase select-none",
        className
      )}
    >
      {Array.from(name.trim())[0] ?? "?"}
    </span>
  )
}

export { Avatar }
