import { describe, expect, it, vi } from 'vitest'
import {
  KILLED_HOST_EXIT_WAIT_MS,
  killRecordedSessionHost,
  PROCESS_START_TOLERANCE_MS,
  type SessionHostKillDependencies,
} from '../session-host-kill'
import type { SessionHostProcessRecord } from '../session-host-process-record'

const STARTED_AT = 1_700_000_000_000
const record: SessionHostProcessRecord = {
  processId: 4242,
  processStartedAt: STARTED_AT,
  hostInstanceId: 'host-old',
}

function fakeKill(overrides: Partial<SessionHostKillDependencies> = {}) {
  let alive = true
  let clock = 0
  const kill = vi.fn((_processId: number) => {
    alive = false
  })
  const dependencies = {
    readProcessRecord: async () => record,
    processExists: () => alive,
    readProcessStartTime: async () => STARTED_AT + 900,
    isOwnershipLockHeld: () => true,
    kill,
    now: () => clock,
    wait: async (milliseconds: number) => {
      clock += milliseconds
    },
    ...overrides,
  } satisfies SessionHostKillDependencies
  return { dependencies, kill }
}

const known = { hostInstanceId: 'host-old', processId: 4242 }

describe('killRecordedSessionHost (ADR 0109)', () => {
  it('kills the recorded process when its start time matches and the lock is held', async () => {
    const { dependencies, kill } = fakeKill()
    await expect(killRecordedSessionHost(known, dependencies)).resolves.toEqual({
      state: 'exited',
      killed: true,
    })
    expect(kill).toHaveBeenCalledWith(4242)
  })

  it.each([
    ['no record', { readProcessRecord: async () => null }, 'no-record'],
    [
      'a start time that differs',
      { readProcessStartTime: async () => STARTED_AT + PROCESS_START_TOLERANCE_MS + 1 },
      'process-id-reused',
    ],
    [
      'an unreadable start time',
      { readProcessStartTime: async () => null },
      'start-time-unreadable',
    ],
    [
      'an unreadable lock',
      {
        isOwnershipLockHeld: () => {
          throw new Error('locked out')
        },
      },
      'lock-unreadable',
    ],
  ] satisfies [string, Partial<SessionHostKillDependencies>, string][])(
    'refuses with %s',
    async (_label, overrides, reason) => {
      const { dependencies, kill } = fakeKill(overrides)
      await expect(killRecordedSessionHost(known, dependencies)).resolves.toEqual({
        state: 'refused',
        reason,
      })
      expect(kill).not.toHaveBeenCalled()
    },
  )

  it.each([
    ['instance', { hostInstanceId: 'host-other' }],
    ['process', { processId: 99 }],
  ])('refuses a record that names another %s', async (_label, other) => {
    const { dependencies, kill } = fakeKill()
    await expect(killRecordedSessionHost(other, dependencies)).resolves.toEqual({
      state: 'refused',
      reason: 'record-names-another-host',
    })
    expect(kill).not.toHaveBeenCalled()
  })

  it('kills nothing once the profile has no owner, even without a record', async () => {
    const { dependencies, kill } = fakeKill({
      isOwnershipLockHeld: () => false,
      readProcessRecord: async () => null,
    })
    await expect(killRecordedSessionHost(known, dependencies)).resolves.toEqual({
      state: 'exited',
      killed: false,
    })
    expect(kill).not.toHaveBeenCalled()
  })

  it('kills nothing when the process is already gone', async () => {
    const { dependencies, kill } = fakeKill({ processExists: () => false })
    await expect(killRecordedSessionHost(known, dependencies)).resolves.toEqual({
      state: 'exited',
      killed: false,
    })
    expect(kill).not.toHaveBeenCalled()
  })

  it('reports a process the system would not kill', async () => {
    const { dependencies } = fakeKill({
      kill: () => {
        throw Object.assign(new Error('not permitted'), { code: 'EPERM' })
      },
    })
    await expect(killRecordedSessionHost(known, dependencies)).resolves.toEqual({
      state: 'refused',
      reason: 'kill-refused',
    })
  })

  it('reports a killed process that does not go away', async () => {
    const { dependencies } = fakeKill({ processExists: () => true })
    const now = vi.spyOn(dependencies, 'now')
    await expect(killRecordedSessionHost(known, dependencies)).resolves.toEqual({
      state: 'still-running',
      processId: 4242,
    })
    expect(now.mock.results.at(-1)?.value).toBeGreaterThanOrEqual(KILLED_HOST_EXIT_WAIT_MS)
  })
})
