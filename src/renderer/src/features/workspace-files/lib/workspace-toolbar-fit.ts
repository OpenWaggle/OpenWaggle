/** The widths, in CSS pixels, a toolbar row has to fit its parts into. */
export interface ToolbarFitInput {
  /** Controls that always stay in the row, in the order they are drawn. */
  readonly fixed: readonly string[]
  /** Controls that can move to the overflow menu, in the order they leave: the first goes first. */
  readonly movable: readonly string[]
  /** Status text, in the order it shows: the last is the first to give way. */
  readonly status: readonly string[]
  /** The natural width of each part, by key; `overflow` is the menu button; `language` is an icon button, as wide as the Edit button gets with its icon only. */
  readonly widths: ReadonlyMap<string, number>
  /** The room the row has between its paddings. */
  readonly available: number
  /** The gap between controls, and between the status text and the controls. */
  readonly controlGap: number
  readonly statusGap: number
}

export interface ToolbarFit {
  /** The movable controls that moved to the overflow menu. */
  readonly overflowed: readonly string[]
  /** The Edit button shows its icon only. */
  readonly compactEdit: boolean
  /** The status parts that have room to show. */
  readonly status: ReadonlySet<string>
}

function width(widths: ReadonlyMap<string, number>, key: string) {
  return widths.get(key) ?? 0
}

function rowWidth(
  keys: readonly string[],
  widths: ReadonlyMap<string, number>,
  gap: number,
  compactEdit: boolean,
) {
  const total = keys.reduce((sum, key) => {
    const own = compactEdit && key === 'edit' ? width(widths, 'language') : width(widths, key)
    return sum + own
  }, 0)
  return total + gap * Math.max(0, keys.length - 1)
}

/**
 * What a toolbar row shows in its room. The controls come first: the status text takes only what
 * they leave and gives way, part by part, down to nothing. When the controls alone do not fit, the
 * least used move to the overflow menu one at a time, and the Edit button shows its icon only as a
 * last resort. A control is never clipped and never drawn over another.
 */
export function fitToolbar(input: ToolbarFitInput) {
  const { fixed, movable, widths, available, controlGap } = input
  let leaving = 0
  let compactEdit = false
  let controls: readonly string[] = []
  for (; leaving <= movable.length; leaving += 1) {
    const kept = movable.slice(leaving)
    controls = [...kept, ...fixed, ...(leaving > 0 ? ['overflow'] : [])]
    if (rowWidth(controls, widths, controlGap, false) <= available) break
  }
  if (leaving > movable.length) {
    leaving = movable.length
    compactEdit = rowWidth(controls, widths, controlGap, false) > available
  }
  const used = rowWidth(controls, widths, controlGap, compactEdit)
  let room = available - used - input.statusGap
  const status = new Set<string>()
  for (const key of input.status) {
    const need = width(widths, key) + (status.size > 0 ? input.statusGap : 0)
    if (need > room) break
    status.add(key)
    room -= need
  }
  return {
    overflowed: movable.slice(0, leaving),
    compactEdit,
    status,
  }
}

export function sameToolbarFit(left: ToolbarFit | null, right: ToolbarFit) {
  if (!left) return false
  return (
    left.compactEdit === right.compactEdit &&
    left.overflowed.join() === right.overflowed.join() &&
    [...left.status].join() === [...right.status].join()
  )
}
