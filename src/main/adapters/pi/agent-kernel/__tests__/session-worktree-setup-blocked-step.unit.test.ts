import { workspaceSetupBlockedMessage } from '@shared/domain/workspace-setup-messages'
import type { WorktreeLaunchProgress } from '@shared/types/background-run'
import { type SessionId, SupportedModelId } from '@shared/types/brand'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  ClaimedSessionWorktreeSetup,
  PendingSessionWorktreeSetup,
} from '../../../../store/session-details'
import { setupSession } from './session-worktree-birth-test-helpers'

vi.mock('../../../../utils/broadcast', () => ({ broadcastToWindows: vi.fn() }))
vi.mock('../../../../store/session-details', () => ({
  claimSessionWorktreeSetup: vi.fn(async (_id: SessionId, pending: PendingSessionWorktreeSetup) => {
    const claimed: ClaimedSessionWorktreeSetup = {
      ...pending,
      state: 'claimed',
      claimToken: 'claim-1',
    }
    return claimed
  }),
  completeSessionWorktreeSetup: vi.fn(async () => undefined),
  getSessionWorktreeSetupDispatch: vi.fn(async () => null),
  releaseSessionWorktreeSetupClaim: vi.fn(async () => undefined),
}))

const { dispatchPendingSessionWorktreeSetup } = await import('../session-worktree-setup-dispatch')
const {
  clearStreamBuffer,
  projectWorktreeLaunchFailure,
  projectWorktreeLaunchProgress,
  startStreamBuffer,
} = await import('../../../../utils/stream-bridge')

const SESSION = setupSession()
const WORKTREE = '/repo/.openwaggle/worktrees/repo/setup-session'
const SETUP_STEP = 'Running project setup'

/** The launch once the run stopped, as the card reads it. */
function stoppedLaunch() {
  return projectWorktreeLaunchFailure(SESSION.id, workspaceSetupBlockedMessage('review-required'))
}

/*
 * QA round 18 (D4). A first send whose Workspace setup needs checking stopped with "Running
 * project setup" ticked as done. Setup never ran: the dispatch reported that it did not start
 * as a `worktree-created` stage, which finishes every open step. It now reports that detail
 * without finishing the setup step.
 */
describe('a Setup action that did not start', () => {
  beforeEach(() => {
    clearStreamBuffer(SESSION.id)
    startStreamBuffer(SESSION.id, SupportedModelId('openai/gpt-5.5'), 'classic')
  })

  it.each([
    ['needs checking', new Error(workspaceSetupBlockedMessage('review-required'))],
    ['could not be dispatched', new Error('setup queue unavailable')],
  ])('leaves its step unfinished when setup %s', async (_name, refusal) => {
    const report = (progress: WorktreeLaunchProgress) =>
      void projectWorktreeLaunchProgress(SESSION.id, progress)
    report({ stage: 'checking-out-files', label: 'Creating worktree ow/a from main', details: [] })
    report({
      stage: 'worktree-created',
      details: ['Created ow/a from main'],
      worktreePath: WORKTREE,
    })

    await expect(
      dispatchPendingSessionWorktreeSetup({
        session: SESSION,
        primaryPath: '/repo',
        sessionId: String(SESSION.id),
        worktreePath: WORKTREE,
        pending: { worktreePath: WORKTREE, generation: 'generation-1', state: 'pending' },
        options: {
          onProgress: report,
          onSetupPending: async () => {
            // prepareActionWorkspace opens the step before it asks for setup.
            report({ stage: 'running-setup', label: SETUP_STEP, details: [] })
            throw refusal
          },
        },
      }),
    ).rejects.toThrow(refusal.message)

    const launch = stoppedLaunch()
    expect(launch?.steps?.map((step) => [step.label, step.completedAt !== undefined])).toEqual([
      ['Creating worktree ow/a from main', true],
      [SETUP_STEP, false],
    ])
    // The dispatch's own report is still in the card's details.
    expect(launch?.details).toContain(`Project Setup action did not start: ${refusal.message}`)
  })
})
