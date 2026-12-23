import type { WorktreeLaunchSnapshot } from '@shared/types/background-run'
import { SessionId } from '@shared/types/brand'
import type {
  PreparationExecution,
  WorkspacePreparation,
} from '@shared/types/workspace-preparation'
import { workspaceSetupBlockedMessage } from '@shared/domain/workspace-setup-messages'
import { screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useBackgroundRunStore } from '@/features/chat/state'
import { attempt, createGroup, GEMINI, GPT, OPUS } from './parallel-waggle-groups.test-support'
import { apiMocks } from './parallel-waggle-overview.api-mocks'
import { renderOverview, resetOverviewEnvironment } from './parallel-waggle-overview.test-support'

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(
    (await import('./parallel-waggle-overview.api-mocks')).apiMocks,
  ),
}))

function failedLaunch(
  overrides: Pick<WorktreeLaunchSnapshot, 'stage'> & { readonly errorMessage?: string },
) {
  return {
    status: 'failed',
    startedAt: 1_000,
    updatedAt: 2_000,
    details: [],
    ...overrides,
  } satisfies WorktreeLaunchSnapshot
}

function cardOf(sessionName: string) {
  const found = screen
    .getAllByRole('article')
    .find((candidate) => within(candidate).queryByText(sessionName) !== null)
  if (found === undefined) throw new Error(`No card for ${sessionName}.`)
  return found
}

function execution(status: PreparationExecution['status']) {
  return {
    status,
    attemptId: null,
    startedAt: null,
    finishedAt: null,
    exitCode: null,
    error: null,
    output: '',
    truncated: false,
  } satisfies PreparationExecution
}

/** The member Session's Workspace setup: one command, still to check or already checked. */
function preparation(review: 'required' | 'enabled') {
  return {
    workspaceId: 'workspace',
    revision: 1,
    snapshot: {
      profile: { id: 'default', name: 'Default' },
      capturedAt: 1,
      definitions: [
        {
          source: 'local',
          review,
          definition: {
            id: 'setup',
            profileId: 'default',
            phase: 'setup',
            invocation: { type: 'command', command: 'bun install', directory: '.' },
          },
        },
      ],
    },
    setup: execution(review === 'required' ? 'review-required' : 'idle'),
    cleanup: execution('idle'),
    updateAvailable: false,
  } satisfies WorkspacePreparation
}

function serveSetup(review: 'required' | 'enabled') {
  apiMocks.manageProjectActions.mockResolvedValue({
    type: 'preparation',
    preparation: preparation(review),
  })
}

const failed = { state: 'failed', replyExcerpt: null, diff: null, costUsd: null } as const

beforeEach(() => {
  resetOverviewEnvironment()
  useBackgroundRunStore.setState(useBackgroundRunStore.getInitialState())
  serveSetup('required')
})

describe('the Overview card of an Attempt that failed before it started', () => {
  it('says why: setup waiting to be checked, the Host sentence, or only that it failed', async () => {
    const launches = useBackgroundRunStore.getState().worktreeLaunchBySessionId
    launches.set(
      SessionId('session-a1'),
      failedLaunch({
        stage: 'worktree-created',
        errorMessage: workspaceSetupBlockedMessage('review-required'),
      }),
    )
    launches.set(
      SessionId('session-a2'),
      failedLaunch({
        stage: 'checking-out-files',
        errorMessage: `Git could not check out the files.\nfatal: ${'x'.repeat(300)}`,
      }),
    )
    await renderOverview(
      createGroup({
        status: 'failed',
        members: [
          attempt('a1', OPUS, 0, failed),
          attempt('a2', GPT, 1, failed),
          attempt('a3', GEMINI, 2, failed),
        ],
      }),
    )

    expect(
      await within(cardOf('Opus 4')).findByText(
        /^Workspace setup is waiting to be checked\. Open this attempt to review it\.$/u,
      ),
    ).toBeInTheDocument()
    expect(
      within(cardOf('GPT-5')).getByText('Git could not check out the files.'),
    ).toBeInTheDocument()
    expect(
      within(cardOf('Gemini 3')).getByText('Its run failed. Open it to see why.'),
    ).toBeInTheDocument()
    expect(screen.queryAllByText('Its run failed. Open it to see why.')).toHaveLength(1)
  })

  it('keeps the reply of an Attempt that ran, and the reason of a setup that failed', async () => {
    useBackgroundRunStore.getState().worktreeLaunchBySessionId.set(
      SessionId('session-a1'),
      failedLaunch({
        stage: 'worktree-created',
        errorMessage: workspaceSetupBlockedMessage('failed'),
      }),
    )
    await renderOverview(
      createGroup({
        status: 'failed',
        members: [
          attempt('a1', OPUS, 0, failed),
          attempt('a2', GPT, 1, { state: 'failed', replyExcerpt: 'Half way there.' }),
          attempt('a3', GEMINI, 2),
        ],
      }),
    )

    expect(within(cardOf('Opus 4')).getByText('Workspace setup failed.')).toBeInTheDocument()
    expect(within(cardOf('GPT-5')).getByText('Half way there.')).toBeInTheDocument()
  })

  it('says only that it failed once the setup was checked, and the waiting reason before', async () => {
    const stoppedAtSetup = failedLaunch({
      stage: 'worktree-created',
      errorMessage: workspaceSetupBlockedMessage('review-required'),
    })
    useBackgroundRunStore
      .getState()
      .worktreeLaunchBySessionId.set(SessionId('session-a1'), stoppedAtSetup)
    const group = createGroup({
      status: 'failed',
      members: [attempt('a1', OPUS, 0, failed), attempt('a2', GPT, 1)],
    })

    serveSetup('required')
    const waiting = await renderOverview(group)
    expect(
      await within(cardOf('Opus 4')).findByText(/^Workspace setup is waiting to be checked\./u),
    ).toBeInTheDocument()
    waiting.unmount()

    serveSetup('enabled')
    await renderOverview(group)
    expect(
      await within(cardOf('Opus 4')).findByText('Its run failed. Open it to see why.'),
    ).toBeInTheDocument()
    expect(screen.queryByText(/Workspace setup is waiting/u)).not.toBeInTheDocument()
  })

  it('shows no failure reason on an Attempt that is running or done, whatever its Session launched with', async () => {
    const launches = useBackgroundRunStore.getState().worktreeLaunchBySessionId
    for (const sessionId of ['session-a1', 'session-a2']) {
      launches.set(
        SessionId(sessionId),
        failedLaunch({
          stage: 'checking-out-files',
          errorMessage: 'Git could not check out the files.',
        }),
      )
    }
    for (const sessionId of ['session-a3', 'session-a4']) {
      launches.set(
        SessionId(sessionId),
        failedLaunch({
          stage: 'worktree-created',
          errorMessage: workspaceSetupBlockedMessage('review-required'),
        }),
      )
    }
    await renderOverview(
      createGroup({
        status: 'running',
        members: [
          attempt('a1', OPUS, 0, { state: 'running', replyExcerpt: null }),
          attempt('a2', GPT, 1, { state: 'done', replyExcerpt: null }),
          attempt('a3', GEMINI, 2, { state: 'running', replyExcerpt: null }),
          attempt('a4', GPT, 3, { state: 'done', replyExcerpt: null }),
        ],
      }),
    )

    expect(within(cardOf('Opus 4')).getByText('Working on it…')).toBeInTheDocument()
    expect(within(cardOf('GPT-5')).getByText('No reply.')).toBeInTheDocument()
    expect(within(cardOf('Gemini 3')).getByText('Working on it…')).toBeInTheDocument()
    expect(screen.queryByText('Git could not check out the files.')).not.toBeInTheDocument()
    expect(screen.queryByText(/Workspace setup is waiting/u)).not.toBeInTheDocument()
  })
})
