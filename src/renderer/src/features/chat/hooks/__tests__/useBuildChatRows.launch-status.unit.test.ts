import type { WorktreeLaunchSnapshot } from '@shared/types/background-run'
import { SessionBranchId, SessionId, SupportedModelId } from '@shared/types/brand'
import { describe, expect, it } from 'vitest'
import { interruptedFirstSendLaunch } from '../../state/background-run-launch-model'
import { buildChatRows, createUserMessage } from './useBuildChatRows.test-utils'

const IDLE_PHASE = { current: null, completed: [], totalElapsedMs: 0 }

function rowsFor(input: {
  readonly firstSendPending?: boolean
  readonly isLoading?: boolean
  readonly isFinishing?: boolean
  readonly error?: Error
  readonly worktreeLaunch?: WorktreeLaunchSnapshot | null
  readonly withAssistant?: boolean
  readonly interrupted?: boolean
}) {
  return buildChatRows({
    messages: [
      createUserMessage('user-1', 'Build it'),
      ...(input.withAssistant
        ? [
            {
              id: 'a-1',
              role: 'assistant' as const,
              parts: [{ type: 'text' as const, content: 'ok' }],
            },
          ]
        : []),
    ],
    isLoading: input.isLoading ?? false,
    ...(input.isFinishing === undefined ? {} : { isFinishing: input.isFinishing }),
    error: input.error,
    lastUserMessage: 'Build it',
    dismissedError: null,
    sessionId: 'session-a',
    waggleMetadataLookup: {},
    phase: IDLE_PHASE,
    ...(input.firstSendPending === undefined ? {} : { firstSendPending: input.firstSendPending }),
    ...(input.interrupted
      ? {
          interruptedRun: {
            runId: 'run-1',
            sessionId: SessionId('session-a'),
            branchId: SessionBranchId('main'),
            runMode: 'classic' as const,
            model: SupportedModelId('openai/gpt-5'),
            interruptedAt: 1,
          },
        }
      : {}),
    ...(input.worktreeLaunch === undefined ? {} : { worktreeLaunch: input.worktreeLaunch }),
  })
}

const phaseLabels = (rows: ReturnType<typeof rowsFor>) =>
  rows.flatMap((row) => (row.type === 'phase-indicator' ? [row.label] : []))

describe('buildChatRows first-send status', () => {
  it('says the session is starting while a first send has not reported anything yet', () => {
    expect(phaseLabels(rowsFor({ firstSendPending: true }))).toEqual(['Starting session'])
  })

  it('hands over to the run, a launch card, an error, or the reply', () => {
    expect(phaseLabels(rowsFor({ firstSendPending: true, isLoading: true }))).toEqual(['Thinking'])
    expect(phaseLabels(rowsFor({ firstSendPending: true, error: new Error('no') }))).toEqual([])
    expect(phaseLabels(rowsFor({ firstSendPending: true, withAssistant: true }))).toEqual([])
    const running: WorktreeLaunchSnapshot = {
      status: 'running',
      stage: 'syncing-branch',
      environment: 'local',
      startedAt: 1,
      updatedAt: 1,
      details: [],
      steps: [{ stage: 'syncing-branch', label: 'Pulling latest changes for main', startedAt: 1 }],
    }
    const rows = rowsFor({ firstSendPending: true, worktreeLaunch: running })
    expect(phaseLabels(rows)).toEqual([])
    expect(rows.some((row) => row.type === 'worktree-launch')).toBe(true)
  })

  it('drops a finished local launch and keeps saying the session is starting until Pi runs', () => {
    const rows = rowsFor({
      firstSendPending: true,
      worktreeLaunch: {
        status: 'complete',
        stage: 'starting-task',
        environment: 'local',
        startedAt: 1,
        updatedAt: 2,
        details: [],
      },
    })
    expect(rows.some((row) => row.type === 'worktree-launch')).toBe(false)
    expect(phaseLabels(rows)).toEqual(['Starting session'])
  })

  it('does not claim the session is starting next to an interrupted first run', () => {
    expect(phaseLabels(rowsFor({ firstSendPending: true, interrupted: true }))).toEqual([])
  })

  it('shows nothing extra for an ordinary session without a pending first send', () => {
    expect(phaseLabels(rowsFor({}))).toEqual([])
  })
})

/*
 * QA round 20: a first send whose worktree could not be made showed the launch card, with the
 * Host's sentence and Retry, Work locally and Cancel, and under it a generic "Something went
 * wrong" card for the same failure.
 */
describe('buildChatRows after a failed launch', () => {
  const failed: WorktreeLaunchSnapshot = {
    status: 'failed',
    stage: 'checking-out-files',
    startedAt: 1,
    updatedAt: 2,
    details: [],
    errorMessage: 'Could not create a worktree for this session: no room.',
  }
  const sentence = new Error('Could not create a worktree for this session: no room.')
  const types = (rows: ReturnType<typeof rowsFor>) => rows.map((row) => row.type)

  it('says the failure once, on the launch card', () => {
    const rows = rowsFor({ firstSendPending: true, error: sentence, worktreeLaunch: failed })

    expect(types(rows)).toContain('worktree-launch')
    expect(types(rows)).not.toContain('error')
  })

  // Review C, round 7: hiding the error from the status rows also let "Finishing" in under the card.
  it('says nothing of finishing under the failed card while the Run settles', () => {
    const rows = rowsFor({ isFinishing: true, error: sentence, worktreeLaunch: failed })

    expect(types(rows)).not.toContain('error')
    expect(phaseLabels(rows)).toEqual([])
  })

  // Review C, round 7: the renderer fails a launch itself, with a generic sentence, when a first
  // Run ends with nothing stored. The Run's own error is then the only statement of the cause.
  it("keeps the Run's error under a launch the renderer marked interrupted", () => {
    const interrupted = interruptedFirstSendLaunch({
      status: 'complete',
      stage: 'starting-task',
      startedAt: 1,
      updatedAt: 2,
      details: ['Starting the task'],
      environment: 'local',
    })
    const cause = new Error('Authentication failed for "anthropic".')
    const rows = rowsFor({ error: cause, worktreeLaunch: interrupted })

    expect(types(rows)).toEqual(expect.arrayContaining(['worktree-launch', 'error']))
    expect(rows.find((row) => row.type === 'error')).toMatchObject({ error: cause })
  })

  // Review C, round 8: a refused Retry gives the launch a new sentence, while the chat keeps the
  // first failure's error, which came back as a second card under the launch card.
  it('says the failure once after a refused Retry gave the launch a new sentence', () => {
    const retried = { ...failed, errorMessage: 'The Session Host is not running.' }
    const rows = rowsFor({ error: sentence, worktreeLaunch: retried })

    expect(types(rows)).toContain('worktree-launch')
    expect(types(rows)).not.toContain('error')
  })

  it('keeps the error card while the launch runs or after it finished', () => {
    for (const status of ['running', 'complete'] as const) {
      const rows = rowsFor({ error: sentence, worktreeLaunch: { ...failed, status } })
      expect(types(rows)).toContain('error')
    }
  })
})
