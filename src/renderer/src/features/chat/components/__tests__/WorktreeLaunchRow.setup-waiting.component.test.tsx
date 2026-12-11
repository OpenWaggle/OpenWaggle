import { workspaceSetupBlockedMessage } from '@shared/domain/workspace-setup-messages'
import type { WorktreeLaunchSnapshot } from '@shared/types/background-run'
import { SessionId } from '@shared/types/brand'
import type {
  PreparationExecution,
  PreparationStatus,
  WorkspacePreparation,
} from '@shared/types/workspace-preparation'
import { screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRendererQueryClient } from '@/queries/query-client'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { useChatStore } from '../../state'

const mocks = vi.hoisted(() => {
  const state: {
    setupStatus: PreparationStatus
    review: 'required' | 'enabled' | 'disabled'
    hasSetup: boolean
  } = { setupStatus: 'review-required', review: 'required', hasSetup: true }
  return state
})

function execution(status: PreparationStatus) {
  const result: PreparationExecution = {
    status,
    attemptId: null,
    startedAt: null,
    finishedAt: null,
    exitCode: null,
    error: null,
    output: '',
    truncated: false,
  }
  return result
}

/** The Session's Workspace setup: one command that needs checking, in `mocks.setupStatus`. */
function preparation() {
  const state: WorkspacePreparation = {
    workspaceId: 'workspace',
    revision: 4,
    snapshot: {
      profile: { id: 'default', name: 'Default' },
      capturedAt: 1,
      definitions: (mocks.hasSetup ? [0] : []).map(() => ({
        source: 'local',
        review: mocks.review,
        definition: {
          id: 'setup',
          profileId: 'default',
          phase: 'setup',
          invocation: { type: 'command', command: 'pnpm install', directory: '.' },
        },
      })),
    },
    setup: execution(mocks.setupStatus),
    cleanup: execution('idle'),
    updateAvailable: false,
  }
  return state
}

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    manageProjectActions: vi.fn(async () => ({ type: 'preparation', preparation: preparation() })),
  }),
}))

const { WorktreeLaunchRow } = await import('../WorktreeLaunchRow')

const SESSION = 'session-a'

/** A first send stopped at its setup, the setup step closed as the QA round 18 card showed it. */
function stoppedAtSetup(status: PreparationStatus, setupClosed = true) {
  const launch: WorktreeLaunchSnapshot = {
    status: 'failed',
    stage: 'running-setup',
    startedAt: 1,
    updatedAt: 6,
    details: [],
    steps: [
      {
        stage: 'preparing-workspace',
        label: 'Preparing the session worktree',
        startedAt: 1,
        completedAt: 2,
      },
      {
        stage: 'checking-out-files',
        label: 'Creating worktree ow/a from main',
        startedAt: 2,
        completedAt: 3,
      },
      {
        stage: 'running-setup',
        label: 'Running project setup',
        startedAt: 4,
        ...(setupClosed ? { completedAt: 5 } : {}),
      },
    ],
    errorMessage: workspaceSetupBlockedMessage(status),
  }
  return launch
}

function stepState(label: string) {
  return screen.getByText(label).parentElement?.getAttribute('data-state')
}

beforeEach(() => {
  mocks.review = 'required'
  mocks.hasSetup = true
  useChatStore.setState({
    activeSessionId: SessionId(SESSION),
    activeSession: {
      id: SessionId(SESSION),
      title: 'Setup waits',
      messages: [],
      projectPath: '/repo',
      createdAt: 1,
      updatedAt: 2,
    },
  })
})

afterEach(() => {
  useChatStore.setState({ activeSessionId: null, activeSession: null })
})

/*
 * QA round 18 (D4). A first send whose Workspace setup needs checking stopped with a card headed
 * "Worktree setup failed" that ticked "Running project setup" as done and crossed out "Starting
 * task". Nothing failed: the setup waits for the person. The card reads the setup's own state.
 */
describe('a launch stopped by setup that waits to be checked', () => {
  it.each([
    ['closed', true],
    ['still open', false],
  ])(
    'says the setup waits, with its step %s, and that the task has not started',
    async (_name, closed) => {
      mocks.setupStatus = 'review-required'
      renderWithQueryClient(
        <WorktreeLaunchRow
          sessionId={SESSION}
          launch={stoppedAtSetup('review-required', closed)}
        />,
      )

      expect(
        await screen.findByRole('region', { name: 'Worktree setup is waiting to be checked' }),
      ).toBeInTheDocument()
      expect(screen.queryByText('Worktree setup failed')).not.toBeInTheDocument()
      expect(screen.queryByText('Running project setup')).not.toBeInTheDocument()
      expect(stepState('Project setup is waiting to be checked')).toBe('waiting')
      expect(stepState('Starting task')).toBe('pending')
      expect(stepState('Preparing the session worktree')).toBe('complete')
    },
  )

  it('still says the setup failed when it did', async () => {
    mocks.setupStatus = 'failed'
    renderWithQueryClient(
      <WorktreeLaunchRow sessionId={SESSION} launch={stoppedAtSetup('failed')} />,
    )

    await waitFor(() => expect(screen.getByText('Worktree setup failed')).toBeInTheDocument())
    expect(screen.queryByText('Project setup is waiting to be checked')).not.toBeInTheDocument()
    expect(stepState('Starting task')).toBe('failed')
  })
})

/*
 * Review of the D4 fix: once the person chose "Continue anyway", checked the setup or ran it, the
 * card still read "Worktree setup failed", above a sentence that asked them to check the setup.
 * It now says where the setup stands, read from its own state, and that Retry starts the task.
 */
describe('a launch stopped by setup the person has since settled', () => {
  it.each([
    [
      'chose Continue anyway',
      'skipped',
      'required',
      'Worktree setup is accepted',
      'Project setup skipped',
      'complete',
      'Workspace setup was skipped. Retry to start the task.',
    ],
    [
      'checked the setup',
      'review-required',
      'enabled',
      'Worktree setup is accepted',
      'Project setup runs when you retry',
      'pending',
      'Workspace setup is checked. Retry to run it and start the task.',
    ],
    // QA round 19 (D19-1): "Keep it off" read as checked, "runs when you retry", and Retry skipped it.
    [
      'kept the setup off',
      'review-required',
      'disabled',
      'Worktree setup is accepted',
      'Project setup kept off',
      'complete',
      'Workspace setup is kept off. Retry to start the task without it.',
    ],
    // Review C, round 5: with no setup command left the card said setup runs, and Retry skipped it.
    [
      'deleted the Setup action and took the new snapshot',
      'review-required',
      null,
      'Worktree setup is accepted',
      'No project setup to run',
      'complete',
      'This Workspace has no setup to run. Retry to start the task.',
    ],
    [
      'ran the setup',
      'succeeded',
      'enabled',
      'Worktree setup finished',
      'Project setup finished',
      'complete',
      'Workspace setup finished. Retry to start the task.',
    ],
    [
      'started the setup, still running',
      'running',
      'enabled',
      'Worktree setup is running',
      'Running project setup',
      'active',
      'Workspace setup is running. Retry when it has finished.',
    ],
  ] as const)(
    'says so when the person %s, and offers Retry',
    async (_name, status, review, heading, step, stepShown, sentence) => {
      mocks.setupStatus = status
      // No review: the snapshot holds no setup command.
      mocks.hasSetup = review !== null
      mocks.review = review ?? 'enabled'
      renderWithQueryClient(
        <WorktreeLaunchRow sessionId={SESSION} launch={stoppedAtSetup('review-required')} />,
      )

      expect(await screen.findByRole('region', { name: heading })).toBeInTheDocument()
      expect(screen.queryByText('Worktree setup failed')).not.toBeInTheDocument()
      expect(stepState(step)).toBe(stepShown)
      expect(stepState('Starting task')).toBe('pending')
      expect(screen.getByText(sentence)).toBeInTheDocument()
      expect(screen.queryByText(/needs you to check it/u)).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled()
    },
  )

  it('turns from waiting to accepted as the person continues, without reading as failed', async () => {
    mocks.setupStatus = 'review-required'
    const view = renderWithQueryClient(
      <WorktreeLaunchRow sessionId={SESSION} launch={stoppedAtSetup('review-required')} />,
    )
    await screen.findByRole('region', { name: 'Worktree setup is waiting to be checked' })

    // "Continue anyway" in Workspace setup: the shared preparation query reads the new state.
    mocks.setupStatus = 'skipped'
    await view.client.invalidateQueries()

    expect(
      await screen.findByRole('region', { name: 'Worktree setup is accepted' }),
    ).toBeInTheDocument()
    expect(screen.queryByText('Worktree setup failed')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled()
  })
})

/*
 * Review round 4 of #610 (A-P2). Every launch that failed once its worktree was made read as
 * stopped by setup, and the setup's state replaced the Host's sentence. In a project with no
 * Setup action (setup always skipped), a worktree that failed its saved-preparation check read
 * "Worktree setup is accepted... Retry to start the task" in grey, and never said why.
 */
describe('a launch that failed after its worktree was made, for another reason', () => {
  it('keeps the Host’s heading and sentence when the setup did not block it', () => {
    mocks.setupStatus = 'skipped'
    mocks.hasSetup = false
    const reason =
      'This worktree no longer matches its saved preparation: /w/a is missing. Move it back.'
    const launch: WorktreeLaunchSnapshot = {
      ...stoppedAtSetup('skipped'),
      stage: 'worktree-created',
      errorMessage: reason,
    }
    // The setup's state is known from the start, as once Session Summary has read it.
    const client = createRendererQueryClient()
    client.setQueryData(['native-actions', '/repo', SESSION, 'preparation'], preparation())
    renderWithQueryClient(<WorktreeLaunchRow sessionId={SESSION} launch={launch} />, client)

    expect(screen.getByRole('region', { name: 'Worktree setup failed' })).toBeInTheDocument()
    expect(screen.getByText(reason)).toHaveClass('text-status-error')
    expect(screen.queryByText('Worktree setup is accepted')).not.toBeInTheDocument()
    expect(screen.queryByText(/Retry to start the task/u)).not.toBeInTheDocument()
  })
})
