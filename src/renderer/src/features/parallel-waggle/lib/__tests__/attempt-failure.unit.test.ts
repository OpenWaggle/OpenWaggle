import { workspaceSetupBlockedMessage } from '@shared/domain/workspace-setup-messages'
import type { WorktreeLaunchSnapshot } from '@shared/types/background-run'
import { describe, expect, it } from 'vitest'
import { failureReasonOf, SETUP_WAITING_REASON } from '../attempt-failure'

function failedLaunch(stage: WorktreeLaunchSnapshot['stage'], errorMessage: string) {
  return {
    status: 'failed',
    stage,
    startedAt: 1_000,
    updatedAt: 2_000,
    details: [],
    errorMessage,
  } satisfies WorktreeLaunchSnapshot
}

const STOPPED_AT_SETUP = failedLaunch(
  'worktree-created',
  workspaceSetupBlockedMessage('review-required'),
)

describe('failureReasonOf', () => {
  it('has no reason without a failed launch', () => {
    expect(failureReasonOf(null, 'waiting')).toBeNull()
    expect(failureReasonOf(undefined, null)).toBeNull()
    expect(failureReasonOf({ ...STOPPED_AT_SETUP, status: 'running' }, 'waiting')).toBeNull()
  })

  it('says the setup waits only while the setup is known to wait', () => {
    expect(failureReasonOf(STOPPED_AT_SETUP, 'waiting')).toBe(SETUP_WAITING_REASON)
  })

  it.each([null, 'running', 'checked', 'skipped', 'ran', 'kept-off', 'none'] as const)(
    'falls back to the default copy for a launch stopped at setup when the setup is %s',
    (setup) => {
      expect(failureReasonOf(STOPPED_AT_SETUP, setup)).toBeNull()
    },
  )

  it('keeps the Host sentence of a setup that failed, whose state is not known', () => {
    const launch = failedLaunch('worktree-created', workspaceSetupBlockedMessage('failed'))
    expect(failureReasonOf(launch, null)).toBe('Workspace setup failed.')
  })

  it('keeps the first sentence of another launch failure, cut to a line', () => {
    const launch = failedLaunch('checking-out-files', 'Git could not check out the files. More.')
    expect(failureReasonOf(launch, null)).toBe('Git could not check out the files.')
    expect(failureReasonOf(launch, 'waiting')).toBe('Git could not check out the files.')
    const long = failedLaunch('checking-out-files', `${'a'.repeat(200)}.`)
    expect(failureReasonOf(long, null)).toHaveLength(140)
  })
})
