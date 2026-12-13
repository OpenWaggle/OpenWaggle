import type { PromptRailHost } from './prompt-rail-input'

/**
 * Where the conversation frame must start for the rail to fit beside it. The frame pads its text
 * by 20px, so the text starts 48px in: the gutter the Codex desktop app asks for, which clears the
 * longest marker (it ends 38px in) by 10px.
 */
const RAIL_GUTTER_PX = 28
const HALF = 0.5
const FRAME_SELECTOR = '[data-chat-content-frame]'

/** The markers of the prompts whose turns are in view, by index; empty when `first > last`. */
export interface PromptRange {
  readonly first: number
  readonly last: number
}

/**
 * Whether the conversation leaves a gutter on its left for the rail. The frames move when a
 * Session Summary docks, so a mounted frame is measured rather than the panel.
 */
export function hasRailGutter(scroller: HTMLElement, content: HTMLElement) {
  const frame = content.querySelector(FRAME_SELECTOR)
  if (!frame) return false
  return (
    frame.getBoundingClientRect().left - scroller.getBoundingClientRect().left >= RAIL_GUTTER_PX
  )
}

/** The index of the first row whose top is at or below `bottom`, or `rows.length`. */
function firstRowIndexFrom(rows: ArrayLike<HTMLElement>, bottom: number) {
  let low = 0
  let high = rows.length
  while (low < high) {
    const middle = (low + high) >>> 1
    const row = rows[middle]
    if (row && row.getBoundingClientRect().top >= bottom) high = middle
    else low = middle + 1
  }
  return low
}

/** Reads which prompt each mounted row is, by the key its element carries. */
interface PromptRows {
  readonly indexByKey: ReadonlyMap<string, number>
  readonly host: PromptRailHost
}

function promptIndexOf(row: HTMLElement | undefined, prompts: PromptRows) {
  const key = row?.getAttribute(prompts.host.rowKeyAttribute)
  return key ? prompts.indexByKey.get(key) : undefined
}

/**
 * The prompt whose turn the row at `from` belongs to: the nearest prompt row at or above it. When
 * the turn began above the mounted window, it is the one before the next prompt below. `null`
 * when no prompt is mounted, which says nothing either way.
 */
function promptOfRow(rows: ArrayLike<HTMLElement>, from: number, prompts: PromptRows) {
  for (let index = from; index >= 0; index -= 1) {
    const prompt = promptIndexOf(rows[index], prompts)
    if (prompt !== undefined) return prompt
  }
  for (let index = from + 1; index < rows.length; index += 1) {
    const prompt = promptIndexOf(rows[index], prompts)
    if (prompt !== undefined) return prompt - 1
  }
  return null
}

/**
 * The prompts whose turns intersect the viewport. A turn runs from its prompt to the next one, so
 * a long reply keeps its marker lit after the prompt itself scrolled away. `null` when the mounted
 * rows cannot tell (no prompt among them), so the caller keeps what it showed.
 *
 * The view starts just below the line a prompt lands on when the rail jumps to it, so the turn
 * that ends on that line, behind the transcript's top fade, is not lit beside the one jumped to.
 *
 * Rows are stacked in order: two binary searches find the visible ones, measuring about
 * 2 x log2(rows) of them however long the transcript is.
 */
export function visiblePromptRange(
  scroller: HTMLElement,
  content: HTMLElement,
  prompts: PromptRows,
) {
  const { host } = prompts
  const rows = content.querySelectorAll<HTMLElement>(`[${host.rowKeyAttribute}]`)
  const bounds = scroller.getBoundingClientRect()
  const start = host.firstRowIndexBelow(rows, bounds.top + host.landingTop + 1)
  const end = firstRowIndexFrom(rows, bounds.bottom) - 1
  // Nothing mounted is in view: the reader is in the space after the last row.
  if (start > end) return null
  const last = promptOfRow(rows, end, prompts)
  const first = promptOfRow(rows, start, prompts)
  if (first === null || last === null) return null
  // Rows above the first prompt (the start of the Session) belong to no turn.
  return { first: Math.max(0, first), last } satisfies PromptRange
}

/**
 * The height of one marker: they are all the same, whatever the root font size makes it. The rail
 * measures it once and keeps it, because reading it after a marker changed forces a layout, which
 * was most of the cost of a pointer crossing the rail.
 */
export function measureMarkerHeight(list: HTMLElement) {
  return list.children.length === 0 ? 0 : list.scrollHeight / list.children.length
}

/** The marker under a pointer at `clientY`, clamped to the rail so a scrub can leave its ends. */
export function markerIndexAt(list: HTMLElement, clientY: number, height: number) {
  if (height === 0) return null
  const offset = clientY - list.getBoundingClientRect().top + list.scrollTop
  return Math.max(0, Math.min(list.children.length - 1, Math.floor(offset / height)))
}

/** The middle of a marker, from the top of the rail as it is scrolled now. */
export function markerMiddle(list: HTMLElement, index: number, height: number) {
  return (index + HALF) * height - list.scrollTop
}

/**
 * Scrolls a rail too long for its height just far enough to show these markers, the first one
 * winning when both cannot fit.
 */
export function revealMarkers(list: HTMLElement, range: PromptRange, height: number) {
  if (range.first > range.last || list.scrollHeight <= list.clientHeight) return
  const bottom = (range.last + 1) * height
  if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight
  const top = range.first * height
  if (top < list.scrollTop) list.scrollTop = top
}
