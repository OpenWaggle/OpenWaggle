const GAP_PX = 6
const VIEWPORT_INSET_PX = 8
/** Wider than this, the tooltip follows the pointer: the middle of a row can be far from it. */
const WIDE_ANCHOR_PX = 240
/** Taller than this, "below the element" is too far from the pointer to read as its tooltip. */
const TALL_ANCHOR_PX = 96
/** The arrow cursor's own height, so the tooltip clears it. */
const CURSOR_PX = 14
const HALF = 2

export interface Box {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
}

export interface TooltipPlacement {
  readonly anchor: Box
  readonly tooltip: { readonly width: number; readonly height: number }
  readonly room: { readonly width: number; readonly height: number }
  /** Where the pointer was, or null when keyboard focus opened the tooltip. */
  readonly pointer: { readonly x: number; readonly y: number } | null
  /** One of a column, such as a list's row: a tooltip under it would cover the next one. */
  readonly stacked: boolean
  /** Native views: they paint over the page, so a tooltip on one is not seen. */
  readonly avoid: readonly Box[]
}

function clamped(value: number, size: number, room: number) {
  return Math.max(VIEWPORT_INSET_PX, Math.min(value, room - size - VIEWPORT_INSET_PX))
}

function overlaps(a: Box, b: Box) {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
}

/**
 * Under the element and centred on it; above it where there is no room or a native view is. A
 * stacked element has it beside it, on the right or else the left, where that has room.
 */
export function placeTooltip({ anchor, tooltip, room, pointer, stacked, avoid }: TooltipPlacement) {
  const tall = pointer !== null && anchor.bottom - anchor.top > TALL_ANCHOR_PX
  const wide = pointer !== null && anchor.right - anchor.left > WIDE_ANCHOR_PX
  const centre = tall || wide ? pointer.x : (anchor.left + anchor.right) / HALF
  const left = clamped(centre - tooltip.width / HALF, tooltip.width, room.width)
  const below = tall ? pointer.y + CURSOR_PX + GAP_PX : anchor.bottom + GAP_PX
  const above = (tall ? pointer.y : anchor.top) - GAP_PX - tooltip.height

  function fits(place: { readonly left: number; readonly top: number }) {
    if (place.left !== clamped(place.left, tooltip.width, room.width)) return false
    if (place.top !== clamped(place.top, tooltip.height, room.height)) return false
    const right = place.left + tooltip.width
    const bottom = place.top + tooltip.height
    return !avoid.some((view) => overlaps({ ...place, right, bottom }, view))
  }
  const middle = (anchor.top + anchor.bottom - tooltip.height) / HALF
  const besideTop = clamped(middle, tooltip.height, room.height)
  const beside = [
    { left: anchor.right + GAP_PX, top: besideTop },
    { left: anchor.left - GAP_PX - tooltip.width, top: besideTop },
  ]
  const places = [...(stacked ? beside : []), { left, top: below }, { left, top: above }]
  return places.find(fits) ?? { left, top: clamped(below, tooltip.height, room.height) }
}
