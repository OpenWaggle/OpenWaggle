import { describe, expect, it } from 'vitest'
import type { ChangeRequestWatchSessionActivity } from '../../ports/change-request-watch-repository'
import { watchWakeHold } from '../change-request-watch-delivery'

const IDLE: ChangeRequestWatchSessionActivity = {
  archived: false,
  activeRunId: null,
  followUpCount: 0,
  piSessionFile: '/sessions/a.jsonl',
  latestRun: null,
}
const QUIET = { runActive: false, piCliWroteLast: false }

describe('A Change request watch wake', () => {
  it('starts a Run only in an idle Session, as a Heartbeat does', () => {
    expect(watchWakeHold(IDLE, QUIET)).toBeNull()
    expect(watchWakeHold({ ...IDLE, activeRunId: 'run-1' }, QUIET)).toBe('busy')
    expect(watchWakeHold(IDLE, { ...QUIET, runActive: true })).toBe('busy')
    expect(watchWakeHold({ ...IDLE, followUpCount: 1 }, QUIET)).toBe('busy')
    expect(watchWakeHold(IDLE, { ...QUIET, piCliWroteLast: true })).toBe('busy')
  })

  it('never wakes an archived or deleted Session', () => {
    expect(watchWakeHold({ ...IDLE, archived: true }, QUIET)).toBe('refused')
    expect(watchWakeHold(null, QUIET)).toBe('refused')
  })
})
