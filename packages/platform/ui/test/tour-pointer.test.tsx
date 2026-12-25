// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { TourPointer, placeTour, type TourRect } from "../src/tour-pointer"

afterEach(cleanup)

const card = { width: 264, height: 120 }
const wide = { width: 1280, height: 800 }
const phone = { width: 390, height: 800 }
const box = (at: { left: number; top: number }): TourRect => ({ ...at, ...card })
const overlap = (a: TourRect, b: TourRect) =>
  a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height

describe("placeTour", () => {
  it("never covers the control, in any corner of a wide screen or a phone", () => {
    for (const screen of [wide, phone]) {
      for (const left of [10, screen.width / 2, screen.width - 50]) {
        for (const top of [10, screen.height / 2, screen.height - 40]) {
          const target = { left, top, width: 40, height: 28 }
          const at = placeTour(target, card, screen)
          expect(overlap(box(at.card), target)).toBe(false)
          expect(at.card.left).toBeGreaterThanOrEqual(0)
          expect(at.card.left + card.width).toBeLessThanOrEqual(screen.width)
        }
      }
    }
  })

  it("keeps clear of the open panel: after it, else under it, else over it", () => {
    const panel = { left: 400, top: 300, width: 260, height: 90 }
    const button = { left: 410, top: 310, width: 60, height: 28 }
    expect(placeTour(button, card, wide, panel).card.left).toBe(676)
    const right = { ...panel, left: 780 }
    expect(placeTour({ ...button, left: 790 }, card, { width: 1100, height: 800 }, right).card).toEqual({ left: 780, top: 406 })
    const low = { left: 12, top: 430, width: 366, height: 350 }
    expect(placeTour({ ...button, left: 24, top: 560 }, card, phone, low).card).toEqual({ left: 12, top: 294 })
  })

  it("covers part of a panel that leaves no room round it, but not the control", () => {
    const button = { left: 24, top: 200, width: 60, height: 28 }
    const at = placeTour(button, card, phone, { left: 0, top: 60, width: 390, height: 700 })
    expect(overlap(box(at.card), button)).toBe(false)
  })
})

describe("TourPointer", () => {
  it("says what to do and where they are, and can be skipped; nothing without a target", () => {
    const onSkip = vi.fn()
    const at = { left: 10, top: 10, width: 40, height: 20 }
    const view = render(<TourPointer target={at} step={2} total={10} title="Accept it" onSkip={onSkip}>Why</TourPointer>)
    expect(screen.getByRole("status").textContent).toContain("Accept it")
    expect(screen.getByText("2 of 10")).toBeTruthy()
    fireEvent.click(screen.getByText("Skip tour"))
    expect(onSkip).toHaveBeenCalledTimes(1)
    view.rerender(<TourPointer target={null} step={2} total={10} title="Accept it" />)
    expect(screen.queryByRole("status")).toBeNull()
  })
})
