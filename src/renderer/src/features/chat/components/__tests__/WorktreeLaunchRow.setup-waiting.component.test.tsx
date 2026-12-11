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
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { useChatStore } from '../../state'

const mocks = vi.hoisted(() => {
  const state: { setupStatus: PreparationStatus } = { setupStatus: 'review-required' }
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
      definitions: [
        {
          source: 'local',
          review: 'required',
          definition: {
            id: 'setup',
            profileId: 'default',
            phase: 'setup',
            invocation: { type: 'command', command: 'pnpm install', directory: '.' },
          },
        },
      ],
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
