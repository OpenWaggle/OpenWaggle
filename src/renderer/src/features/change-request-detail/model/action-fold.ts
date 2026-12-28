/*
 * The header's action row keeps to one line at every width (issue #702, QA round 2). The row is
 * the `actions` container, so its own width decides, not the window's: the list may sit beside it.
 * As the row narrows, its buttons give way in one order, each step only once the row is too narrow
 * for what the steps before it left:
 *
 * 1. the host's button (GitHub) becomes its icon alone;
 * 2. Watch becomes its icon alone;
 * 3. the leading icons go from Open Session, Open in Changes, Work on this and Merge;
 * 4. Watch and the host's button move into the ⋯ menu;
 * 5. Open in Changes and a linked request's Work on this move into the ⋯ menu;
 * 6. Merge says its method's short name (Merge, Squash, Rebase), the full one still its name.
 *
 * Each step's width is worked out from the row's own buttons and labels, so a short row gives way
 * later than a long one, and rounded up to a whole rem. After every
 * step the row fits the narrowest detail (20rem: the list beside a page of 672px).
 */

import {
  FIRST_FOLD_REM,
  HIDE_BELOW_REM,
  LAST_FOLD_REM,
  SHOW_BELOW_REM,
} from './action-fold-classes'

/** The row's buttons, by what each says. A label of null is a button the row does not have. */
export interface ActionRow {
  /** The filled first button: Open Session, or Work on this when no Session links the request. */
  readonly lead: string | null
  /** A linked request's other ways in, which may move into the menu: Open in Changes, Work on this. */
  readonly linked: readonly string[]
  readonly watch: boolean
  /** Every label the merge button can show (each method's, and "Merging…"); empty for none. */
  readonly merge: readonly string[]
  /** The host's name on its button, GitHub or GitLab. */
  readonly host: string
  /** The ⋯ menu has items of its own (link to a Session, ready, draft, close, delete the branch). */
  readonly menu: boolean
}

/** Where a step applies: below a width in rem, at no width, or at every width. */
type FoldPoint = number | 'never' | 'always'

/** The narrowest the row gets: the detail beside the list on a page of 672px, less its inset. */
export const NARROWEST_ROW_PX = 320
const REM_PX = 16

function hideBelow(point: FoldPoint) {
  if (point === 'never') return ''
  if (point === 'always') return 'hidden'
  return HIDE_BELOW_REM[point] ?? 'hidden'
}

function showBelow(point: FoldPoint) {
  if (point === 'never') return 'hidden'
  if (point === 'always') return ''
  return SHOW_BELOW_REM[point] ?? ''
}

/*
 * Widths in px at the app's 12px button text, measured in the app (system font, medium weight).
 * A label not listed counts 0.6em a character. Every width is taken 3% wider before it is
 * rounded up, for fonts that set wider than the one measured.
 */
const TEXT_PX: Readonly<Record<string, number>> = {
  'Open Session': 79.3,
  'Open in Changes': 98.6,
  'Work on this': 72.2,
  'Starting…': 56.6,
  Watching: 54.2,
  'Create a merge commit': 134.9,
  'Squash and merge': 107.6,
  'Rebase and merge': 107.3,
  'Merging…': 57.7,
  Merge: 36.6,
  Squash: 42.9,
  Rebase: 42.5,
  GitHub: 40.5,
  GitLab: 37.9,
}
const CHARACTER_PX = 7.2
const MARGIN = 1.03
/** A button's padding and border, its icon with the gap after it, and an icon-only button. */
const FRAME_PX = 22
const ICON_PX = 20
const ICON_BUTTON_PX = 36
const GAP_PX = 6

/**
 * The row's height for every button: one that has folded to its icon, the merge chevron and ⋯
 * would be 2px shorter than one with words, and sit off its line.
 */
export const ACTION_HEIGHT_CLASS = 'h-7.5'

/** Each method's short name, said on Merge when the row is narrowest. */
export const SHORT_MERGE_LABEL: Readonly<Record<string, string>> = {
  'Create a merge commit': 'Merge',
  'Squash and merge': 'Squash',
  'Rebase and merge': 'Rebase',
}

function textPx(label: string) {
  return TEXT_PX[label] ?? label.length * CHARACTER_PX
}

/** The widest of some labels. */
function widestPx(labels: readonly string[]) {
  return Math.max(0, ...labels.map(textPx))
}

/** The steps, in the order the row takes them, as above. */
export type FoldStep =
  | 'host-icon'
  | 'watch-icon'
  | 'no-icons'
  | 'into-menu'
  | 'linked-into-menu'
  | 'short-merge'

/** How far the row has given way: the steps applied. */
type Steps = ReadonlySet<FoldStep>

function buttonPx(label: string, icon: boolean) {
  return FRAME_PX + textPx(label) + (icon ? ICON_PX : 0)
}

/** The width of each of the row's linked and leading buttons, Merge with its chevron, in px. */
function leadingPx(row: ActionRow, steps: Steps) {
  const icons = !steps.has('no-icons')
  const linked = steps.has('linked-into-menu') ? [] : row.linked
  const lead = row.lead === null ? [] : [row.lead]
  const labels = steps.has('short-merge')
    ? row.merge.map((label) => SHORT_MERGE_LABEL[label] ?? label)
    : row.merge
  const merge =
    row.merge.length > 0 ? [buttonPx('', icons) + widestPx(labels) + ICON_BUTTON_PX] : []
  return [...[...lead, ...linked].map((label) => buttonPx(label, icons)), ...merge]
}

/** The width of Watch, the host's button and the ⋯ menu's, where the row shows them, in px. */
function trailingPx(row: ActionRow, steps: Steps) {
  const inRow = !steps.has('into-menu')
  const watchPx = steps.has('watch-icon') ? ICON_BUTTON_PX : buttonPx('Watching', true)
  const hostPx = steps.has('host-icon') ? ICON_BUTTON_PX : buttonPx(row.host, true)
  const menuHolds = row.menu || !inRow || (steps.has('linked-into-menu') && row.linked.length > 0)
  return [
    ...(row.watch && inRow ? [watchPx] : []),
    ...(inRow ? [hostPx] : []),
    ...(menuHolds ? [ICON_BUTTON_PX] : []),
  ]
}

/** The row's width in px with some steps applied. */
export function rowPx(row: ActionRow, steps: Steps) {
  const widths = [...leadingPx(row, steps), ...trailingPx(row, steps)]
  return widths.reduce((sum, width) => sum + width, 0) + GAP_PX * Math.max(0, widths.length - 1)
}

/** The smallest width in whole rem the row needs whole, or never where the narrowest row holds it. */
function pointFor(px: number) {
  const needed = px * MARGIN
  if (needed <= NARROWEST_ROW_PX) return 'never'
  const rem = Math.max(FIRST_FOLD_REM, Math.ceil(needed / REM_PX))
  return rem > LAST_FOLD_REM ? 'always' : rem
}

/** The steps this row has, in order: a step with nothing to fold is left out. */
function stepsOf(row: ActionRow) {
  const steps: FoldStep[] = [
    'host-icon',
    ...(row.watch ? (['watch-icon'] as const) : []),
    'no-icons',
    'into-menu',
    ...(row.linked.length > 0 ? (['linked-into-menu'] as const) : []),
    ...(row.merge.length > 0 ? (['short-merge'] as const) : []),
  ]
  return steps
}

/** Where each step applies: below the size the row needs with the steps before it. */
export function foldPoints(row: ActionRow) {
  const applied = new Set<FoldStep>()
  const points = new Map<FoldStep, FoldPoint>()
  for (const step of stepsOf(row)) {
    points.set(step, pointFor(rowPx(row, applied)))
    applied.add(step)
  }
  return points
}

/** The classes each part of the row takes, from where its steps apply. */
export function actionFold(row: ActionRow) {
  const points = foldPoints(row)
  const at = (step: FoldStep) => points.get(step) ?? 'never'
  const menuFrom = at('into-menu')
  return {
    hostLabel: hideBelow(at('host-icon')),
    watchLabel: hideBelow(at('watch-icon')),
    icons: hideBelow(at('no-icons')),
    /** Watch and the host's button move into the menu at some width. */
    movesToMenu: menuFrom !== 'never',
    /** Watch and the host's button, in the row and in the menu. */
    toMenu: hideBelow(menuFrom),
    inMenu: showBelow(menuFrom),
    /** Open in Changes and a linked request's Work on this move into the menu at some width. */
    linkedMovesToMenu: at('linked-into-menu') !== 'never',
    /** Open in Changes and a linked request's Work on this. */
    linkedToMenu: hideBelow(at('linked-into-menu')),
    linkedInMenu: showBelow(at('linked-into-menu')),
    mergeLong: hideBelow(at('short-merge')),
    mergeShort: showBelow(at('short-merge')),
    /** The ⋯ menu is there: it has items of its own, or something moves in at some width. */
    hasMenu: row.menu || menuFrom !== 'never',
    /** The ⋯ menu's button: always where it has items of its own, else once something moves in. */
    menu: row.menu ? '' : showBelow(menuFrom),
    /** The line between moved buttons and the menu's own items, where both show. */
    separator: row.menu ? showBelow(menuFrom) : 'hidden',
  }
}

export type ActionFold = ReturnType<typeof actionFold>
