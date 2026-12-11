import type { WindowBounds } from './ports/desktop-shell/desktop-windows'

/** The size a first pop-out opens at (decision 10). */
export const POP_OUT_DEFAULT_SIZE = { width: 420, height: 600 } as const
/**
 * The smallest a pop-out can be (decision 11): the chat's minimum width, and a height that keeps
 * an Authorization request docked to the composer usable.
 */
export const POP_OUT_MINIMUM_SIZE = { width: 420, height: 400 } as const
/** The space between a first pop-out and the corner of its display's work area. */
const POP_OUT_CORNER_MARGIN = 24
/**
 * How much of a saved place's top edge must be on a display for the user to reach it and drag the
 * window: a strip of the header this tall, and this wide.
 */
const REACHABLE_TITLE_STRIP = { height: 32, width: 120 } as const

function overlaps(bounds: WindowBounds, area: WindowBounds) {
  return (
    bounds.x < area.x + area.width &&
    bounds.x + bounds.width > area.x &&
    bounds.y < area.y + area.height &&
    bounds.y + bounds.height > area.y
  )
}

const HALF = 0.5

function centre(bounds: WindowBounds) {
  return { x: bounds.x + bounds.width * HALF, y: bounds.y + bounds.height * HALF }
}

function contains(area: WindowBounds, point: { readonly x: number; readonly y: number }) {
  return (
    point.x >= area.x &&
    point.x < area.x + area.width &&
    point.y >= area.y &&
    point.y < area.y + area.height
  )
}

/** The display a window is on: the one holding its centre, else one it overlaps, else primary. */
function displayOf(window: WindowBounds | null, workAreas: readonly WindowBounds[]) {
  if (window === null) return workAreas[0] ?? null
  const middle = centre(window)
  return (
    workAreas.find((area) => contains(area, middle)) ??
    workAreas.find((area) => overlaps(window, area)) ??
    workAreas[0] ??
    null
  )
}

/** The bottom right corner of `area`, at the default size, inside it. */
function bottomRight(area: WindowBounds | null) {
  const { width, height } = POP_OUT_DEFAULT_SIZE
  const bounds: WindowBounds =
    area === null
      ? { x: 0, y: 0, width, height }
      : {
          x: Math.max(area.x, area.x + area.width - width - POP_OUT_CORNER_MARGIN),
          y: Math.max(area.y, area.y + area.height - height - POP_OUT_CORNER_MARGIN),
          width,
          height,
        }
  return bounds
}

/** Whether the top of `bounds`, its header, can be reached and dragged on some work area. */
function titleReachable(bounds: WindowBounds, workAreas: readonly WindowBounds[]) {
  const strip = { height: REACHABLE_TITLE_STRIP.height, width: bounds.width }
  return workAreas.some((area) => {
    const left = Math.max(bounds.x, area.x)
    const right = Math.min(bounds.x + strip.width, area.x + area.width)
    const top = Math.max(bounds.y, area.y)
    const bottom = Math.min(bounds.y + strip.height, area.y + area.height)
    return right - left >= REACHABLE_TITLE_STRIP.width && bottom - top >= strip.height
  })
}

/** How much of `bounds` is on `area`, in square pixels. */
function overlapOn(bounds: WindowBounds, area: WindowBounds) {
  const width = Math.min(bounds.x + bounds.width, area.x + area.width) - Math.max(bounds.x, area.x)
  const height =
    Math.min(bounds.y + bounds.height, area.y + area.height) - Math.max(bounds.y, area.y)
  return Math.max(0, width) * Math.max(0, height)
}

/**
 * The work area a window across displays belongs to: the one holding most of it. The first one
 * that held its title strip shrank a window left mostly on a large display to a smaller one, and
 * moved it there.
 */
function areaHoldingMost(bounds: WindowBounds, workAreas: readonly WindowBounds[]) {
  let best: WindowBounds | null = null
  for (const area of workAreas) {
    if (best === null || overlapOn(bounds, area) > overlapOn(bounds, best)) best = area
  }
  return best
}

/** No smaller than the minimum, and no larger than `area` unless the minimum is. */
function sizeWithin(saved: WindowBounds, area: WindowBounds) {
  const fit = (size: number, room: number, minimum: number) =>
    Math.max(minimum, Math.min(size, room))
  return {
    width: fit(saved.width, area.width, POP_OUT_MINIMUM_SIZE.width),
    height: fit(saved.height, area.height, POP_OUT_MINIMUM_SIZE.height),
  }
}

/** The smallest move of `start` that puts `size` inside the area; its start when it is smaller. */
function startWithin(start: number, size: number, areaStart: number, areaSize: number) {
  return Math.max(areaStart, Math.min(start, areaStart + areaSize - size))
}

/**
 * The saved place at the size it opens at. A size that had to change is moved inside the work
 * area, or a size clamped to it would keep its place and hang off the far edge; a place the user
 * left partly off screen at a size that fits stays where it is.
 */
function placeWithin(saved: WindowBounds, area: WindowBounds) {
  const size = sizeWithin(saved, area)
  const fits = size.width === saved.width && size.height === saved.height
  const bounds: WindowBounds = fits
    ? { x: saved.x, y: saved.y, ...size }
    : {
        x: startWithin(saved.x, size.width, area.x, area.width),
        y: startWithin(saved.y, size.height, area.y, area.height),
        ...size,
      }
  return bounds
}

/**
 * Where a pop-out opens (`docs/specs/session-pop-out.md`, decision 11): where the user last left
 * one, at that size, made no larger than the work area of the display holding most of it, and
 * moved inside it when its size changed; the first time, and when the top of that place, where the window is dragged from,
 * is on no display any more, at the bottom right of the main window's display (the primary
 * display when the main window is closed).
 */
export function popOutWindowBounds(input: {
  readonly saved: WindowBounds | null
  readonly mainWindow: WindowBounds | null
  readonly workAreas: readonly WindowBounds[]
}) {
  const { saved, workAreas } = input
  const area =
    saved !== null && titleReachable(saved, workAreas) ? areaHoldingMost(saved, workAreas) : null
  if (saved !== null && area !== null) return placeWithin(saved, area)
  return bottomRight(displayOf(input.mainWindow, workAreas))
}
