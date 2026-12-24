/**
 * Where a menu or popover goes when the place its classes give it does not fit in the window
 * (`docs/specs/session-pop-out.md`, "Content at 420px"). A window cannot draw outside itself, so a
 * menu that opens past its edge is cut off: in a 420px Session pop-out the thinking level's menu
 * opened right of its button and showed only "Off".
 *
 * Pure geometry in viewport pixels, so it is tested without a layout engine. A panel that fits
 * where it was placed, `PANEL_EDGE_INSET_PX` inside the window, stays there, so nothing changes
 * where there is room.
 */

export interface FitBox {
  readonly top: number
  readonly right: number
  readonly bottom: number
  readonly left: number
}

export interface PanelFitInput {
  /** The panel as its classes placed it, with no size limit applied. */
  readonly panel: FitBox
  /** What the panel hangs from: its trigger, or the caret of a suggestion list. */
  readonly anchor: FitBox
  /** Where the panel may draw: the window, less any ancestor that clips it. */
  readonly bounds: FitBox
}

export interface PanelPlacement {
  readonly left: number
  readonly top: number
  /** Set when the panel is wider than the room, so it narrows instead of drawing outside. */
  readonly maxWidth: number | null
  /** Set when neither side has room for the whole panel, so it scrolls inside itself. */
  readonly maxHeight: number | null
}

/** The space kept between a moved panel and the edge it would otherwise touch. */
export const PANEL_EDGE_INSET_PX = 8
const FALLBACK_GAP_PX = 4
/**
 * Less room than a menu's row, 28px at its smallest, shows none of its items. Clips that leave a
 * panel less than this leave it where its classes put it, as before the fit: the Files editor's
 * language and encoding menus hang from a 36px toolbar that clips them, and the fit drew each as an
 * empty strip over the toolbar's Edit button, where base showed nothing.
 */
const SMALLEST_SHOWN_ROOM_PX = 24
/** A small window gives up at most a quarter of its size to the inset. */
const MAXIMUM_INSET_SHARE = 4

function width(box: FitBox) {
  return box.right - box.left
}

function height(box: FitBox) {
  return box.bottom - box.top
}

/** The bounds less the inset, unless the bounds are too small to give any up. */
function usableBounds(bounds: FitBox) {
  const inset = Math.min(
    PANEL_EDGE_INSET_PX,
    Math.max(0, width(bounds) / MAXIMUM_INSET_SHARE),
    Math.max(0, height(bounds) / MAXIMUM_INSET_SHARE),
  )
  const usable: FitBox = {
    top: bounds.top + inset,
    right: bounds.right - inset,
    bottom: bounds.bottom - inset,
    left: bounds.left + inset,
  }
  return usable
}

function clamp(value: number, minimum: number, maximum: number) {
  return Math.max(minimum, Math.min(value, maximum))
}

function fitsAcross(input: PanelFitInput) {
  return input.panel.left >= input.bounds.left && input.panel.right <= input.bounds.right
}

function fitsDown(input: PanelFitInput) {
  return input.panel.top >= input.bounds.top && input.panel.bottom <= input.bounds.bottom
}

/**
 * Across: keep the placed edge when it fits, else line the panel up with the anchor's other edge,
 * else push it inside the window. A panel wider than the window narrows to it. A caret has no
 * other edge: its list is pushed inside, as little as it takes. Lined up with the caret instead, a
 * `#` typed at the end of a line in a 760px window drew the list over the sidebar, past the
 * Composer's left edge.
 */
function placeAcross(input: PanelFitInput, usable: FitBox) {
  const { panel, anchor } = input
  if (fitsAcross({ ...input, bounds: usable })) return { left: panel.left, maxWidth: null }
  const room = Math.max(0, width(usable))
  const panelWidth = Math.min(width(panel), room)
  const startAligned = Math.abs(panel.left - anchor.left) <= Math.abs(panel.right - anchor.right)
  const fromStart = anchor.left
  const fromEnd = anchor.right - panelWidth
  const fits = (left: number) => left >= usable.left && left + panelWidth <= usable.right
  const [preferred, other] = startAligned ? [fromStart, fromEnd] : [fromEnd, fromStart]
  const left = fits(preferred)
    ? preferred
    : width(anchor) > 0 && fits(other)
      ? other
      : clamp(preferred, usable.left, usable.right - panelWidth)
  return { left, maxWidth: width(panel) > room ? room : null }
}

/**
 * Keep the placed side when the whole panel fits there, else take the other side when it fits
 * there, else the roomier side (the placed one on a tie).
 */
function opensAboveWhenFitted(
  opensAbove: boolean,
  panelHeight: number,
  above: number,
  below: number,
) {
  const [placed, other] = opensAbove ? [above, below] : [below, above]
  if (panelHeight <= placed) return opensAbove
  if (panelHeight <= other) return !opensAbove
  return opensAbove ? above >= below : above > below
}

/** Down: the side with room, and a scrolling panel when neither side holds all of it. */
function placeDown(input: PanelFitInput, usable: FitBox) {
  const { panel, anchor } = input
  if (fitsDown({ ...input, bounds: usable })) return { top: panel.top, maxHeight: null }
  const opensAbove = panel.bottom <= anchor.top
  const placedGap = opensAbove ? anchor.top - panel.bottom : panel.top - anchor.bottom
  const gap = placedGap >= 0 ? placedGap : FALLBACK_GAP_PX
  const above = Math.max(0, anchor.top - gap - usable.top)
  const below = Math.max(0, usable.bottom - anchor.bottom - gap)
  const panelHeight = height(panel)
  const useAbove = opensAboveWhenFitted(opensAbove, panelHeight, above, below)
  const room = useAbove ? above : below
  const shownHeight = Math.min(panelHeight, room)
  return {
    top: useAbove ? anchor.top - gap - shownHeight : anchor.bottom + gap,
    maxHeight: panelHeight > room ? room : null,
  }
}

/**
 * Where to put a panel that does not fit where its classes placed it, the inset inside the bounds;
 * `null` when it fits, so the caller leaves it alone.
 */
export function fitPanelInside(input: PanelFitInput) {
  // Inside by the inset, as every panel the fit places is: the thinking menu at 110% fitted the
  // window 2px from its right edge, so nothing moved it.
  const usable = usableBounds(input.bounds)
  const inset = { ...input, bounds: usable }
  if (fitsAcross(inset) && fitsDown(inset)) return null
  const placement: PanelPlacement = { ...placeAcross(input, usable), ...placeDown(input, usable) }
  return showsNothing(placement.maxWidth) || showsNothing(placement.maxHeight) ? null : placement
}

function showsNothing(room: number | null) {
  return room !== null && room < SMALLEST_SHOWN_ROOM_PX
}

/** The part of `box` inside `clip`; an empty result keeps its edges crossed at the clip. */
export function intersectBoxes(box: FitBox, clip: FitBox) {
  const inside: FitBox = {
    top: Math.max(box.top, clip.top),
    right: Math.min(box.right, clip.right),
    bottom: Math.min(box.bottom, clip.bottom),
    left: Math.max(box.left, clip.left),
  }
  return inside
}
