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

  it('shows the host’s reason under Merge when the verdict names other blockers', async () => {
    const reason = 'Repository rules require a linear history.'
    const merge = await showOverview({
      reviewDecision: 'changes-requested',
      merge: { allowed: false, reason, methods: ['merge'] },
    })

    expect(screen.getByText('A reviewer requested changes.')).toBeInTheDocument()
    expect(merge).toBeDisabled()
    expect(merge).toHaveAccessibleDescription(reason)
    expect(merge).not.toHaveAttribute('title')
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
