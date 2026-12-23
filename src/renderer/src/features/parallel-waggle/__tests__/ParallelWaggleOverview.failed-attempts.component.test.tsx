import { SessionId } from '@shared/types/brand'
import type { WorktreeLaunchSnapshot } from '@shared/types/background-run'
import { workspaceSetupBlockedMessage } from '@shared/domain/workspace-setup-messages'
import { screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useBackgroundRunStore } from '@/features/chat/state'
import { attempt, createGroup, GEMINI, GPT, OPUS } from './parallel-waggle-groups.test-support'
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

const failed = { state: 'failed', replyExcerpt: null, diff: null, costUsd: null } as const

beforeEach(() => {
  resetOverviewEnvironment()
  useBackgroundRunStore.setState(useBackgroundRunStore.getInitialState())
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
      within(cardOf('Opus 4')).getByText(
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
})
