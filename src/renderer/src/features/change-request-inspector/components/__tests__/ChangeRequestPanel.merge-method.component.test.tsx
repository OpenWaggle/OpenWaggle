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

async function showMergeControls(overrides: Partial<VcsChangeRequestDetails>) {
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
  return {
    merge: screen.getByRole('button', { name: 'Merge' }),
    method: screen.getByLabelText('Merge method'),
  }
}

function refused(reason: string) {
  const merge: VcsChangeRequestDetails['merge'] = { allowed: false, reason, methods: ['merge'] }
  return merge
}

describe('the merge method follows Merge', () => {
  beforeEach(() => {
    resetInspectorApi()
  })

  it('can be chosen while Merge can run', async () => {
    const { merge, method } = await showMergeControls({})

    expect(merge).toBeEnabled()
    expect(method).toBeEnabled()
  })

  // The host refuses each of these, as its driver reports.
  it.each<[string, Partial<VcsChangeRequestDetails>]>([
    ['a draft', { state: 'draft', merge: refused('Mark it ready for review first.') }],
    ['a closed request', { state: 'closed', merge: refused('Only an open request merges.') }],
    ['a merged request', { state: 'merged', merge: refused('Only an open request merges.') }],
    ['a request the host blocks', { merge: refused('A required review is missing.') }],
  ])('is off, and looks off, for %s', async (_name, overrides) => {
    const { merge, method } = await showMergeControls(overrides)

    expect(merge).toBeDisabled()
    expect(method).toBeDisabled()
    expect(method).toHaveClass('disabled:opacity-50')
  })
})
