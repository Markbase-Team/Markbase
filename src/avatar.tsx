import { cn } from "./utils"

/**
 * A person as a circle: their photo when there is one, otherwise their initial.
 * Decoration: their name is always beside it.
 */
function Avatar({ name, src, className }: { name: string; src?: string; className?: string }) {
  const circle = "inline-flex size-7 shrink-0 rounded-full select-none"
  if (src) {
    return <img data-slot="avatar" src={src} alt="" aria-hidden="true" className={cn(circle, "object-cover", className)} />
  }
  return (
    <span
      data-slot="avatar"
      aria-hidden="true"
      className={cn(
        circle,
        "items-center justify-center bg-muted text-xs font-medium text-muted-foreground uppercase",
        className
      )}
    >
      {Array.from(name.trim())[0] ?? "?"}
    </span>
  )
}

export { Avatar }
