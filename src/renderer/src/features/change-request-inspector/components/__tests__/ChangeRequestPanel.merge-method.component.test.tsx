import { WorkingPath } from '@shared/types/brand'
import type { VcsChangeRequestDetails } from '@shared/types/git'
import { screen, within } from '@testing-library/react'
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
}

function mergeControls() {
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
    await showMergeControls({})
    const { merge, method } = mergeControls()

    expect(merge).toBeEnabled()
    expect(method).toBeEnabled()
  })

  // Checked against `MERGE_METHOD_LABEL[value]` in ChangeRequestMergeControls.tsx: the list read
  // the method ids, "merge" and "squash", where the page's Merge says the host's words.
  it('names each method in the host’s words', async () => {
    await showMergeControls({
      merge: { allowed: true, reason: null, methods: ['merge', 'squash'] },
    })

    const options = within(mergeControls().method).getAllByRole('option')
    expect(options.map((option) => option.textContent)).toEqual([
      'Create a merge commit',
      'Squash and merge',
    ])
  })

  // The host refuses each of these, as its driver reports.
  it.each<[string, Partial<VcsChangeRequestDetails>]>([
    ['a draft', { state: 'draft', merge: refused('Mark it ready for review first.') }],
    ['a request the host blocks', { merge: refused('A required review is missing.') }],
  ])('is off, and looks off, for %s', async (_name, overrides) => {
    await showMergeControls(overrides)
    const { merge, method } = mergeControls()

    expect(merge).toBeDisabled()
    expect(method).toBeDisabled()
    expect(method).toHaveClass('disabled:opacity-50')
  })

  // QA: a merged request still showed "Mergeability: Being worked out" and a dimmed Merge.
  it.each<[string, VcsChangeRequestDetails['state']]>([
    ['merged', 'merged'],
    ['closed', 'closed'],
  ])('is gone with Merge and the mergeability once the request is %s', async (_name, state) => {
    await showMergeControls({ state, mergeability: 'unknown', merge: refused('Not open.') })

    expect(screen.queryByRole('button', { name: 'Merge' })).toBeNull()
    expect(screen.queryByLabelText('Merge method')).toBeNull()
    expect(screen.queryByText('Mergeability')).toBeNull()
    expect(screen.queryByText('Being worked out')).toBeNull()
    expect(screen.queryByText('Not open.')).toBeNull()
    expect(screen.getByRole('button', { name: 'Open on GitHub' })).toBeInTheDocument()
  })

  // Checked against `selected.merge.methods.length === 0` in ChangeRequestMergeControls.tsx:
  // TanStack Source names no method for a merge it refuses, and the inspector drew an empty
  // method list beside a dimmed Merge, where the page draws no Merge.
  it('is gone with Merge when the host offers no method', async () => {
    const reason = 'A required check failed.'
    await showMergeControls({ merge: { allowed: false, reason, methods: [] } })

    expect(screen.queryByRole('button', { name: 'Merge' })).toBeNull()
    expect(screen.queryByLabelText('Merge method')).toBeNull()
    expect(screen.getByRole('button', { name: 'Open on GitHub' })).toBeInTheDocument()
  })
})
