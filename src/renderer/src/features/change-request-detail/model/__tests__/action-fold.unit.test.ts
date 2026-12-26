import { describe, expect, it } from 'vitest'
import {
  type ActionRow,
  actionFold,
  type FoldStep,
  foldPoints,
  NARROWEST_ROW_PX,
  rowPx,
} from '../action-fold'

/* The header's action row gives way in one order and fits the narrowest detail (issue #702). */

const ALL_MERGE_LABELS = [
  'Create a merge commit',
  'Squash and merge',
  'Rebase and merge',
  'Merging…',
]

const OPEN: ActionRow = {
  lead: 'Work on this',
  linked: [],
  watch: false,
  merge: ALL_MERGE_LABELS,
  host: 'GitHub',
  menu: true,
}
const LINKED: ActionRow = {
  ...OPEN,
  lead: 'Open Session',
  linked: ['Open in Changes', 'Work on this'],
  watch: true,
}

/**
 * Every combination the row can show: linked or not, each merge label, draft, merged, closed.
 * Outside every project, Work on this says the same and is as wide.
 */
const ROWS: Readonly<Record<string, ActionRow>> = {
  open: OPEN,
  'open, GitLab': { ...OPEN, host: 'GitLab' },
  'open, squash only': { ...OPEN, merge: ['Squash and merge', 'Merging…'] },
  'open, merge commit only': { ...OPEN, merge: ['Create a merge commit', 'Merging…'] },
  linked: LINKED,
  'linked, off the branch': { ...LINKED, linked: ['Work on this'] },
  draft: { ...OPEN, merge: [] },
  'linked draft': { ...LINKED, merge: [] },
  merged: { ...OPEN, lead: null, merge: [], menu: false },
  'merged, linked': { ...LINKED, linked: ['Open in Changes'], merge: [], menu: false },
  closed: { ...OPEN, lead: null, merge: [] },
}

/** The width in px a step applies below; 0 where it never does. */
function belowPx(row: ActionRow, step: FoldStep) {
  const point = foldPoints(row).get(step)
  if (point === undefined || point === 'never') return 0
  return point === 'always' ? Number.POSITIVE_INFINITY : point * 16
}

describe('action row fold', () => {
  // Checked against `pointFor` and `stepsOf` in action-fold.ts.
  it.each(Object.entries(ROWS))('fits the narrowest row once every step applies: %s', (_, row) => {
    const steps = new Set(foldPoints(row).keys())

    expect(rowPx(row, steps)).toBeLessThanOrEqual(NARROWEST_ROW_PX)
  })

  // Checked against the order of `stepsOf` in action-fold.ts.
  it('gives way in order: GitHub to its icon, then Watch, then both into the menu', () => {
    const host = belowPx(LINKED, 'host-icon')
    const watch = belowPx(LINKED, 'watch-icon')
    const menu = belowPx(LINKED, 'into-menu')

    expect(host).toBeGreaterThan(watch)
    expect(watch).toBeGreaterThan(menu)
    expect(menu).toBeGreaterThan(belowPx(LINKED, 'linked-into-menu'))
    expect(belowPx(LINKED, 'linked-into-menu')).toBeGreaterThan(belowPx(LINKED, 'short-merge'))
  })

  // Checked against `TEXT_PX` in action-fold.ts: the longest merge label needs more room.
  it('gives way sooner for a longer merge label', () => {
    const squash = belowPx(ROWS['open, squash only'] ?? OPEN, 'host-icon')

    expect(belowPx(ROWS['open, merge commit only'] ?? OPEN, 'host-icon')).toBeGreaterThan(squash)
  })

  // Checked against `hasMenu` and `movesToMenu` in action-fold.ts.
  it('leaves a row that fits at every width alone, with no menu to open', () => {
    const fold = actionFold({ ...OPEN, merge: [], menu: false })

    expect(fold.hostLabel).toBe('')
    expect(fold.movesToMenu).toBe(false)
    expect(fold.hasMenu).toBe(false)
  })
})
