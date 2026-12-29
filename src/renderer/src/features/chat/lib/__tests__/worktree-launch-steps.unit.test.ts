import type { WorktreeLaunchSnapshot } from '@shared/types/background-run'
import { describe, expect, it } from 'vitest'
import {
  formatLaunchDuration,
  launchStepAnnouncement,
  launchStepViews,
} from '../worktree-launch-steps'

function launch(overrides: Partial<WorktreeLaunchSnapshot>) {
  const snapshot: WorktreeLaunchSnapshot = {
    status: 'running',
    stage: 'fetching-base',
    startedAt: 1,
    updatedAt: 1,
    details: [],
    steps: [
      {
        stage: 'preparing-workspace',
        label: 'Preparing the session worktree',
        startedAt: 1,
        completedAt: 2,
      },
      { stage: 'fetching-base', label: 'Pulling latest main from origin', startedAt: 2 },
    ],
    ...overrides,
  }
  return snapshot
}

const states = (value: WorktreeLaunchSnapshot) =>
  launchStepViews(value)?.map((step) => [step.label, step.state])

describe('launchStepViews', () => {
  it('lists every reported step with open ones active and the task pending', () => {
    expect(states(launch({}))).toEqual([
      ['Preparing the session worktree', 'complete'],
      ['Pulling latest main from origin', 'active'],
      ['Starting task', 'pending'],
    ])
  })

  it('shows parallel steps in progress together', () => {
    expect(
      states(
        launch({
          stage: 'connecting-tools',
          steps: [
            { stage: 'syncing-branch', label: 'Pulling', startedAt: 1 },
            { stage: 'connecting-tools', label: 'Connecting', startedAt: 1 },
          ],
        }),
      ),
    ).toEqual([
      ['Pulling', 'active'],
      ['Connecting', 'active'],
      ['Starting task', 'pending'],
    ])
  })

  it('makes starting the task current once no step is open', () => {
    const closed = launch({
      stage: 'worktree-created',
      steps: [{ stage: 'fetching-base', label: 'Pulling', startedAt: 1, completedAt: 2 }],
    })
    expect(states(closed)?.at(-1)).toEqual(['Starting task', 'active'])
    expect(states({ ...closed, status: 'failed' })?.at(-1)).toEqual(['Starting task', 'failed'])
  })

  it('fails the step that was running and leaves the task pending', () => {
    expect(states(launch({ status: 'failed' }))?.slice(1)).toEqual([
      ['Pulling latest main from origin', 'failed'],
      ['Starting task', 'pending'],
    ])
  })

  it('completes every step when the launch is complete', () => {
    expect(
      states(launch({ status: 'complete', stage: 'starting-task' }))?.every(
        ([, state]) => state === 'complete',
      ),
    ).toBe(true)
  })

  it('leaves unlabelled snapshots from an older Host to the legacy presentation', () => {
    const unlabelled: WorktreeLaunchSnapshot = {
      status: 'running',
      stage: 'fetching-base',
      startedAt: 1,
      updatedAt: 1,
      details: [],
    }
    expect(launchStepViews(unlabelled)).toBeNull()
  })

  it('announces every step running in parallel', () => {
    const parallel = launchStepViews(
      launch({
        stage: 'connecting-tools',
        steps: [
          { stage: 'syncing-branch', label: 'Pulling', startedAt: 1 },
          { stage: 'connecting-tools', label: 'Connecting', startedAt: 1 },
        ],
      }),
    )
    expect(launchStepAnnouncement(parallel ?? [], 'Session setup failed', '')).toBe(
      'Pulling, Connecting',
    )
  })

  it('announces the active step, or the failure with its reason', () => {
    const running = launchStepViews(launch({})) ?? []
    expect(launchStepAnnouncement(running, 'Worktree setup failed', '')).toBe(
      'Pulling latest main from origin',
    )
    const failed = launchStepViews(launch({ status: 'failed' })) ?? []
    expect(launchStepAnnouncement(failed, 'Worktree setup failed', 'offline')).toBe(
      'Worktree setup failed: offline',
    )
  })

  it('formats elapsed durations cleanly across the 60s rounding boundary', () => {
    expect(formatLaunchDuration(50)).toBe('')
    expect(formatLaunchDuration(1_800)).toBe('1.8s')
    expect(formatLaunchDuration(59_949)).toBe('59.9s')
    expect(formatLaunchDuration(59_950)).toBe('1m 0s')
    expect(formatLaunchDuration(72_400)).toBe('1m 12s')
  })
})
