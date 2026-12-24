import { WorkingPath } from '@shared/types/brand'
import type { MergeChangeRequestResult, VcsChangeRequestDetails } from '@shared/types/git'
import { QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createRendererQueryClient } from '@/queries/query-client'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { ChangeRequestPanel } from '../ChangeRequestPanel'
import { resetInspectorApi } from './inspector-fixtures'

const apiMocks = vi.hoisted(() => ({
  getPanel: vi.fn(),
  merge: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: {
    // The tabs' reads and the Host's change events, answered empty.
    ...(await import('./inspector-fixtures')).inspectorApi,
    getChangeRequestPanel: apiMocks.getPanel,
    mergeChangeRequest: apiMocks.merge,
  },
}))

function details(url: string) {
  const reference = url.endsWith('/8') ? '8' : '7'
  const result: VcsChangeRequestDetails = {
    title: `Request ${reference}`,
    url,
    baseRef: 'main',
    headRef: `feature/${reference}`,
    state: 'open',
    reference,
    headCommit: `head-${reference}`,
    author: 'octocat',
    changedFiles: 1,
    additions: 1,
    deletions: 0,
    files: [],
    checks: [],
    reviewDecision: 'approved',
    mergeability: 'mergeable',
    commentsCount: 0,
    reviewsCount: 0,
    reviewThreadsCount: 0,
    unresolvedReviewThreadsCount: 0,
    merge: { allowed: true, reason: null, methods: ['merge', 'squash'] },
  }
  return result
}

function panel(url: string, session = url.endsWith('/8') ? 'b' : 'a') {
  return (
    <ChangeRequestPanel
      sessionId={`session-${session}`}
      workingPath={WorkingPath(`/repo/${session}`)}
      requestUrl={url}
      open
      onClose={vi.fn()}
      onSelectRequest={vi.fn()}
      onOpenDiff={vi.fn()}
      markdown={String}
    />
  )
}

function deferred<T>() {
  let settle: ((value: T) => void) | undefined
  const promise = new Promise<T>((resolve) => {
    settle = resolve
  })
  return {
    promise,
    resolve(value: T) {
      if (!settle) throw new Error('Deferred promise was not initialized.')
      settle(value)
    },
  }
}

describe('ChangeRequestPanel identity', () => {
  beforeEach(() => {
    resetInspectorApi()
    apiMocks.getPanel.mockReset().mockImplementation(async (_sessionId, _path, url: string) => ({
      ok: true,
      snapshot: {
        provider: { id: 'github', host: 'github.com' },
        currentRef: details(url).headRef,
        account: null,
        selected: details(url),
        changeRequests: [details(url)],
      },
    }))
    apiMocks.merge.mockReset().mockResolvedValue({
      ok: true,
      changeRequest: { ...details('https://github.com/o/r/pull/7'), state: 'merged' },
    })
  })

  it('resets completed merge state when the bound request changes', async () => {
    const view = renderWithQueryClient(panel('https://github.com/o/r/pull/7'))
    await screen.findByRole('heading', { name: 'Request 7' })
    fireEvent.change(screen.getByLabelText('Merge method'), { target: { value: 'squash' } })
    fireEvent.click(screen.getByRole('button', { name: 'Merge' }))
    expect(await screen.findByText('Merge completed.')).toBeInTheDocument()

    view.rerender(
      <QueryClientProvider client={view.client}>
        {panel('https://github.com/o/r/pull/8')}
      </QueryClientProvider>,
    )

    expect(await screen.findByRole('heading', { name: 'Request 8' })).toBeInTheDocument()
    expect(screen.queryByText('Merge completed.')).toBeNull()
    expect(screen.getByLabelText('Merge method')).toHaveValue('merge')
  })

  it('ignores a previous request merge that finishes after the identity changes', async () => {
    const pending = deferred<MergeChangeRequestResult>()
    apiMocks.merge.mockReturnValue(pending.promise)
    const view = renderWithQueryClient(panel('https://github.com/o/r/pull/7'))
    await screen.findByRole('heading', { name: 'Request 7' })
    fireEvent.click(screen.getByRole('button', { name: 'Merge' }))
    await waitFor(() => expect(apiMocks.merge).toHaveBeenCalledOnce())

    view.rerender(
      <QueryClientProvider client={view.client}>
        {panel('https://github.com/o/r/pull/8')}
      </QueryClientProvider>,
    )
    expect(await screen.findByRole('heading', { name: 'Request 8' })).toBeInTheDocument()

    await act(async () => {
      pending.resolve({
        ok: true,
        changeRequest: { ...details('https://github.com/o/r/pull/7'), state: 'merged' },
      })
      await pending.promise
    })

    expect(screen.queryByText('Merge completed.')).toBeNull()
    expect(screen.getByRole('heading', { name: 'Request 8' })).toBeInTheDocument()
  })

  it('keeps the chosen tab per Session, even for a request two Sessions link', async () => {
    const url = 'https://github.com/o/r/pull/7'
    const client = createRendererQueryClient()
    // One tree throughout, so the panel stays mounted as the Session changes.
    const inTree = (session: string) => (
      <QueryClientProvider client={client}>{panel(url, session)}</QueryClientProvider>
    )
    const view = render(inTree('a'))
    const show = (session: string) => view.rerender(inTree(session))
    const selectedTab = () => screen.getByRole('tab', { selected: true })
    await screen.findByRole('heading', { name: 'Request 7' })
    fireEvent.click(screen.getByRole('tab', { name: 'Checks' }))
    expect(selectedTab()).toHaveTextContent('Checks')

    show('b')
    await screen.findByRole('heading', { name: 'Request 7' })
    expect(selectedTab()).toHaveTextContent('Overview')

    show('a')
    await screen.findByRole('heading', { name: 'Request 7' })
    expect(selectedTab()).toHaveTextContent('Checks')
  })
})
