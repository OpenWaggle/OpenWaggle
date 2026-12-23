import { describe, expect, it } from 'vitest'
import { classifySqliteStatement, SyncStallTracker } from '../sync-stall-attribution'

describe('SyncStallTracker', () => {
  it('records only spans at or above the threshold with static metrics', () => {
    let nowMs = 0
    const tracker = new SyncStallTracker({
      thresholdMs: 50,
      maxSpans: 4,
      now: () => nowMs,
    })

    tracker.measure('fast:op', () => {
      nowMs += 49
    })
    expect(tracker.drain()).toEqual([])

    const result = tracker.measure(
      'outbound:encode-json',
      () => {
        nowMs += 82
        return { bytes: 2048 }
      },
      (value) => ({ bytes: value.bytes, count: 1 }),
    )
    expect(result).toEqual({ bytes: 2048 })
    expect(tracker.drain()).toEqual([
      { phase: 'outbound:encode-json', durationMs: 82, bytes: 2048, count: 1 },
    ])
    // Drain empties the ring buffer.
    expect(tracker.drain()).toEqual([])
  })

  it('retains only the newest maxSpans entries in chronological order', () => {
    const tracker = new SyncStallTracker({ thresholdMs: 50, maxSpans: 3 })
    for (let index = 1; index <= 5; index += 1) {
      tracker.record(`phase:${String(index)}`, 50 + index, { count: index })
    }
    expect(tracker.drain()).toEqual([
      { phase: 'phase:3', durationMs: 53, count: 3 },
      { phase: 'phase:4', durationMs: 54, count: 4 },
      { phase: 'phase:5', durationMs: 55, count: 5 },
    ])
  })

  it('tracks nested active phases and cleans up even on throw', () => {
    let nowMs = 0
    const tracker = new SyncStallTracker({ thresholdMs: 50, now: () => nowMs })
    let observedInside: readonly string[] = []

    expect(() =>
      tracker.measure('outer', () => {
        const endInner = tracker.start('inner')
        observedInside = tracker.activePhases()
        try {
          nowMs += 65
          throw new Error('boom')
        } finally {
          endInner({ detail: 'failed' })
        }
      }),
    ).toThrow('boom')

    expect(observedInside).toEqual(['outer', 'inner'])
    expect(tracker.activePhases()).toEqual([])
    expect(tracker.drain()).toEqual([
      { phase: 'inner', durationMs: 65, detail: 'failed' },
      { phase: 'outer', durationMs: 65 },
    ])
  })

  it('clears accumulated spans without returning them', () => {
    const tracker = new SyncStallTracker({ thresholdMs: 50 })
    tracker.record('session:hydrate-tree', 120, { count: 400 })
    tracker.clear()
    expect(tracker.drain()).toEqual([])
  })
})

describe('classifySqliteStatement', () => {
  it.each([
    [
      "SELECT id, content_json FROM session_nodes WHERE session_id = 'secret-id' AND content_json LIKE '%pii%'",
      'sqlite:select:session_nodes',
    ],
    ['INSERT OR REPLACE INTO session_branches (id) VALUES (?)', 'sqlite:insert:session_branches'],
    ['UPDATE OR IGNORE "sessions" SET title = ? WHERE id = ?', 'sqlite:update:sessions'],
    ['DELETE FROM session_active_runs WHERE session_id = ?', 'sqlite:delete:session_active_runs'],
    ['-- comment\n/* block */ PRAGMA main.wal_checkpoint(PASSIVE)', 'sqlite:pragma:wal_checkpoint'],
    [
      'WITH RECURSIVE workers(id) AS (SELECT child_session_id FROM session_spawn_lineage) SELECT * FROM workers',
      'sqlite:with:session_spawn_lineage',
    ],
    ['BEGIN IMMEDIATE', 'sqlite:begin'],
    ['COMMIT', 'sqlite:commit'],
    ['ROLLBACK TO SAVEPOINT sp1', 'sqlite:rollback'],
    ['', 'sqlite:other'],
  ])('redacts SQL statements to static verb and table labels: %s', (sqlText, expected) => {
    expect(classifySqliteStatement(sqlText)).toBe(expected)
  })
})
