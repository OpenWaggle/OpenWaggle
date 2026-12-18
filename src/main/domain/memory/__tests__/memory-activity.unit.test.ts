import { describe, expect, it } from 'vitest'
import {
  countMemoryActivity,
  forgetMemoryActivity,
  type MemoryActivity,
  pruneMemoryActivity,
} from '../memory-activity'

const NOW = Date.UTC(2026, 11, 15)
const DAY = 86_400_000

const at = (daysAgo: number, kind: MemoryActivity['kind'], noteId = 'n_1') => ({
  kind,
  at: NOW - daysAgo * DAY,
  noteId,
})

describe('Memory activity counts', () => {
  it('counts each kind of the last 30 days only', () => {
    const activities = [
      at(31, 'saved'),
      at(30, 'saved'),
      at(2, 'saved'),
      at(1, 'undone'),
      at(1, 'edited'),
      at(0, 'deleted'),
    ]
    expect(countMemoryActivity(activities, NOW)).toEqual({
      days: 30,
      saved: 2,
      undone: 1,
      deleted: 1,
      edited: 1,
    })
    expect(pruneMemoryActivity(activities, NOW)).toEqual(activities.slice(1))
  })

  it('forgets only the most recent entry of the kind for each note', () => {
    const activities = [
      at(3, 'deleted', 'n_a'),
      at(2, 'deleted', 'n_a'),
      at(2, 'edited', 'n_a'),
      at(1, 'deleted', 'n_b'),
    ]
    expect(forgetMemoryActivity(activities, 'deleted', ['n_a'])).toEqual([
      at(3, 'deleted', 'n_a'),
      at(2, 'edited', 'n_a'),
      at(1, 'deleted', 'n_b'),
    ])
  })
})
