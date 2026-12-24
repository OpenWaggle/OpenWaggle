import { WorkingPath } from '@shared/types/brand'
import type { VcsChangeRequestDetails } from '@shared/types/git'
import { screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { ChangeRequestPanel } from '../ChangeRequestPanel'
import {
  inspectorApi,
  panelSnapshot,
  REQUEST_URL,
  requestDetails,
  resetInspectorApi,
} from './inspector-fixtures'

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('./inspector-fixtures')).inspectorApi,
}))

async function showOverview(overrides: Partial<VcsChangeRequestDetails>) {
  inspectorApi.getChangeRequestPanel.mockResolvedValue(panelSnapshot(requestDetails(overrides)))
  renderWithQueryClient(
    <ChangeRequestPanel
      sessionId="session-a"
      workingPath={WorkingPath('/repo/session-a')}
      requestUrl={REQUEST_URL}
      open
      onClose={vi.fn()}
      onSelectRequest={vi.fn()}
      onOpenDiff={vi.fn()}
      markdown={String}
    />,
  )
  await screen.findByRole('heading', { name: 'Ship lifecycle panel' })
  return screen.getByRole('button', { name: 'Merge' })
}

describe('why Merge is off', () => {
  beforeEach(() => {
    resetInspectorApi()
  })

  it('never says nothing blocks a merge the host refuses without a reason', async () => {
    const merge = await showOverview({
      merge: { allowed: false, reason: null, methods: ['merge'] },
    })

    expect(merge).toBeDisabled()
    expect(screen.getByRole('heading', { name: 'What blocks a merge' })).toBeInTheDocument()
    expect(
      screen.getByText('GitHub does not allow a merge yet and has not said why.'),
    ).toBeInTheDocument()
    expect(screen.queryByText('Nothing blocks a merge.')).toBeNull()
  })

  it('does not repeat the host’s reason under Merge when the verdict names blockers', async () => {
    const merge = await showOverview({
      state: 'draft',
      mergeability: 'conflicting',
      merge: {
        allowed: false,
        reason: 'Mark this pull request ready for review before merging.',
        methods: ['merge'],
      },
    })

    expect(merge).toBeDisabled()
    expect(screen.queryByText('Mark this pull request ready for review before merging.')).toBeNull()
    // The verdict says why, and names Merge's reason for a screen reader.
    expect(merge).toHaveAccessibleDescription(
      'This pull request is a draft. Mark it ready for review to merge it. It has conflicts with main. Resolve them before merging.',
    )
  })

  it('does not repeat that a merged request merged', async () => {
    const merge = await showOverview({
      state: 'merged',
      merge: { allowed: false, reason: 'Only an open pull request can be merged.', methods: [] },
    })

    expect(screen.getByText('This pull request is merged.')).toBeInTheDocument()
    expect(screen.queryByText('Only an open pull request can be merged.')).toBeNull()
    expect(merge).toBeDisabled()
  })

  it('turns Merge off, and says why, when the host gave no head commit to pin it to', async () => {
    const merge = await showOverview({ headCommit: null })

    expect(merge).toBeDisabled()
    expect(
      screen.getByText(
        'OpenWaggle does not know this pull request’s head commit yet, so it cannot merge it.',
      ),
    ).toBeInTheDocument()
    expect(screen.queryByText('Nothing blocks a merge.')).toBeNull()
  })
})
