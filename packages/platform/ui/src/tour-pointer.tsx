"use client"

import * as React from "react"
import { createPortal } from "react-dom"

import { cn } from "./utils"

/** A box on the screen, in window coordinates. */
export interface TourRect {
  left: number
  top: number
  width: number
  height: number
}

const CARD_WIDTH = 264
/** How far the ring stands off what it goes round. */
const RING = 5
/** From the cursor's tip to the card, down and across. */
const DROP = 26
const EDGE = 12
/** How long the pointer takes to travel to its next place (the transition below). */
const TRAVEL_MS = 480

const clamp = (n: number, low: number, high: number) => Math.min(Math.max(n, low), Math.max(low, high))

/**
 * Where the cursor's tip and the card go. The card hangs off the cursor's
 * tail, below and to the right, and flips to whichever side has room. With
 * `clear` (an open menu or panel that `target` is in) it stands beside that
 * instead, or under or over it, so that it does not cover the choices it is about.
 */
export function placeTour(target: TourRect, card: { width: number; height: number }, screen: { width: number; height: number }, clear?: TourRect | null) {
  // On something wide the tip goes near its end, not its middle, to leave the words readable.
  const inset = Math.min(target.width / 2, 18)
  const below = target.top + target.height + DROP + card.height + EDGE <= screen.height
  const right = target.left + target.width - inset + 14 + card.width + EDGE <= screen.width
  const tip = {
    x: right ? target.left + target.width - inset : target.left + inset,
    y: below ? target.top + target.height - Math.min(target.height / 3, 8) : target.top + Math.min(target.height / 3, 8),
  }
  let left = right ? tip.x + 14 : tip.x - 14 - card.width
  let top = below ? tip.y + DROP : tip.y - DROP - card.height
  if (clear) {
    const middle = target.top + target.height / 2 - card.height / 2
    // After it, under it, over it, then before it, where the text it is about
    // usually is: the first with room. With room for none, on the panel but off
    // the control itself.
    const places = [
      { left: clear.left + clear.width + 16, top: middle },
      { left: clear.left, top: clear.top + clear.height + 16 },
      { left: clear.left, top: clear.top - 16 - card.height },
      { left: clear.left - 16 - card.width, top: middle },
    ]
    const fits = places.find((p) =>
      p.top === middle ? p.left >= EDGE && p.left + card.width + EDGE <= screen.width : p.top >= EDGE && p.top + card.height + EDGE <= screen.height
    )
    if (fits) ({ left, top } = fits)
  }
  return {
    tip,
    right,
    below,
    card: { left: clamp(left, EDGE, screen.width - card.width - EDGE), top: clamp(top, EDGE, screen.height - card.height - EDGE) },
  }
}

/**
 * The pointer of a guided tour: a lime cursor, like a collaborator's, that
 * travels to the one thing to click next, a glow round that thing, and a card
 * that says why. It only shows; the page under it stays usable, and whoever
 * draws it decides when it moves on. Clicks go through everything but the
 * card's own button.
 */
export function TourPointer({
  target,
  clear = null,
  step,
  total,
  title,
  children,
  onSkip,
  skipLabel = "Skip tour",
}: {
  /** What to click, on the screen now. Null while it is not there: nothing shows. */
  target: TourRect | null
  /** An open menu or panel the target is in, which the card must not cover. */
  clear?: TourRect | null
  /** Counted from 1. */
  step: number
  total: number
  title: string
  children?: React.ReactNode
  onSkip?: () => void
  skipLabel?: string
}) {
  const cardRef = React.useRef<HTMLDivElement>(null)
  const [height, setHeight] = React.useState(120)
  React.useLayoutEffect(() => {
    if (cardRef.current) setHeight(cardRef.current.offsetHeight)
  }, [title, children, target === null])

  // It travels between steps, and only then: following a scroll it must keep
  // up with the page, not trail behind it.
  const [travelling, setTravelling] = React.useState(true)
  React.useEffect(() => {
    setTravelling(true)
    const done = setTimeout(() => setTravelling(false), TRAVEL_MS)
    return () => clearTimeout(done)
  }, [step])

  if (!target || typeof document === "undefined") return null
  const at = placeTour(target, { width: CARD_WIDTH, height }, { width: window.innerWidth, height: window.innerHeight }, clear)
  const travel = travelling && "transition-[left,top,width,height] duration-[480ms] ease-[cubic-bezier(.22,1,.36,1)] motion-reduce:transition-none"

  return createPortal(
    <div data-slot="tour-pointer" className="pointer-events-none fixed inset-0 z-[70] overflow-hidden">
      <div
        aria-hidden="true"
        className={cn(
          "absolute rounded-lg shadow-[0_0_0_2px_var(--primary),0_0_0_3px_color-mix(in_oklch,var(--foreground)_55%,transparent),0_0_28px_8px_color-mix(in_oklch,var(--primary)_75%,transparent)]",
          travel
        )}
        style={{ left: target.left - RING, top: target.top - RING, width: target.width + RING * 2, height: target.height + RING * 2 }}
      >
        <div className="absolute animate-[tour-ripple_1.8s_ease-out_infinite] rounded-xl border-2 border-primary motion-reduce:hidden" />
      </div>

      <div
        ref={cardRef}
        role="status"
        className={cn("absolute rounded-xl bg-popover p-3.5 text-popover-foreground shadow-xl ring-1 ring-foreground/10", travel)}
        style={{ ...at.card, width: CARD_WIDTH }}
      >
        <p className="text-sm leading-snug font-semibold">{title}</p>
        {children && <div className="mt-1 text-xs leading-relaxed text-muted-foreground">{children}</div>}
        <div className="mt-3 flex items-center gap-2">
          <div className="h-1 flex-1 overflow-hidden rounded-full bg-muted" aria-hidden="true">
            <div className="h-full rounded-full bg-primary transition-[width] duration-500" style={{ width: `${(step / total) * 100}%` }} />
          </div>
          <span className="text-[11px] text-muted-foreground tabular-nums">
            {step} of {total}
          </span>
          {onSkip && (
            <button
              type="button"
              onClick={onSkip}
              className="pointer-events-auto -my-1 -mr-1.5 rounded-md px-1.5 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              {skipLabel}
            </button>
          )}
        </div>
      </div>

      <div aria-hidden="true" className={cn("absolute size-0", travel)} style={{ left: at.tip.x, top: at.tip.y }}>
        {/* Drawn pointing up and to the left; turned to point back at the target from whichever side it is on. */}
        <div style={{ transform: `scale(${at.right ? 1 : -1}, ${at.below ? 1 : -1})` }}>
          <svg
            viewBox="0 0 28 28"
            className="absolute top-0 left-0 size-7 animate-[tour-nudge_1.8s_ease-in-out_infinite] fill-primary stroke-primary-foreground drop-shadow-[0_3px_6px_rgb(0_0_0/0.28)] motion-reduce:animate-none"
          >
            <path d="M2.2 2.2 24 10.4c1.1.4 1 1.9-.1 2.2l-8.3 2.4a1.6 1.6 0 0 0-1.1 1.1l-2.4 8.3c-.3 1.1-1.8 1.2-2.2.1Z" strokeWidth="1.6" strokeLinejoin="round" />
          </svg>
        </div>
      </div>
    </div>,
    document.body
  )
}
