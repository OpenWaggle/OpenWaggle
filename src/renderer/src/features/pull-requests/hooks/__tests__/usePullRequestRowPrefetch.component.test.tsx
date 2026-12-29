import { QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRendererQueryClient } from '@/queries/query-client'
import { Button } from '@/shared/ui/Button'
import {
  resetPullRequestRowPrefetchForTests,
  ROW_PREFETCH_INTENT_MS,
  usePullRequestRowPrefetch,
} from '../usePullRequestRowPrefetch'

/*
 * Targeted regression tests for `usePullRequestRowPrefetch` (#702 review):
 * - concurrency capped at 2 in-flight prefetches
 * - slots released cleanly when IPC rejects
 * - pending dwell timer cancelled when `selected` or `url` changes
 */

const bridge = vi.hoisted(() => ({
  api: { readChangeRequest: vi.fn() },
}))
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApiOf(bridge),
}))
vi.mock('../../components/ChangeRequestDetailSlot', () => ({
  preloadChangeRequestDetail: vi.fn(() => Promise.resolve()),
}))

function deferred<T>() {
  let resolve: (value: T) => void = () => {}
  let reject: (reason?: unknown) => void = () => {}
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function RowHarness({
  label,
  url,
  selected = false,
}: {
  readonly label: string
  readonly url: string
  readonly selected?: boolean
}) {
  const intent = usePullRequestRowPrefetch(url, selected)
  return (
    <Button type="button" {...intent}>
      {label}
    </Button>
  )
}

beforeEach(() => {
  resetPullRequestRowPrefetchForTests()
  bridge.api = { readChangeRequest: vi.fn() }
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('usePullRequestRowPrefetch', () => {
  it('caps concurrent prefetches at 2 and releases slots on IPC rejection', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const firstPending = deferred<never>()
    const secondPending = deferred<never>()
    const thirdPending = deferred<never>()
    const byUrl = new Map([
      ['https://github.com/acme/widgets/pull/1', firstPending],
      ['https://github.com/acme/widgets/pull/2', secondPending],
      ['https://github.com/acme/widgets/pull/3', thirdPending],
    ])
    bridge.api.readChangeRequest.mockImplementation(
      (target: { readonly url: string }) => byUrl.get(target.url)?.promise ?? Promise.resolve({}),
    )
    const client = createRendererQueryClient()
    render(
      <QueryClientProvider client={client}>
        <RowHarness label="Row 1" url="https://github.com/acme/widgets/pull/1" />
        <RowHarness label="Row 2" url="https://github.com/acme/widgets/pull/2" />
        <RowHarness label="Row 3" url="https://github.com/acme/widgets/pull/3" />
      </QueryClientProvider>,
    )

    // Dwell on Row 1 and Row 2 -> both start (2 in flight, cap reached).
    fireEvent.pointerEnter(screen.getByRole('button', { name: 'Row 1' }))
    fireEvent.pointerEnter(screen.getByRole('button', { name: 'Row 2' }))
    await act(() => vi.advanceTimersByTimeAsync(ROW_PREFETCH_INTENT_MS + 10))
    expect(bridge.api.readChangeRequest).toHaveBeenCalledWith(
      { url: 'https://github.com/acme/widgets/pull/1' },
      'detail',
    )
    expect(bridge.api.readChangeRequest).toHaveBeenCalledWith(
      { url: 'https://github.com/acme/widgets/pull/2' },
      'detail',
    )

    // Row 3 while 2 are in flight does NOT start.
    fireEvent.pointerEnter(screen.getByRole('button', { name: 'Row 3' }))
    await act(() => vi.advanceTimersByTimeAsync(ROW_PREFETCH_INTENT_MS + 10))
    expect(bridge.api.readChangeRequest).not.toHaveBeenCalledWith(
      { url: 'https://github.com/acme/widgets/pull/3' },
      'detail',
    )

    // Rejecting Row 1 releases its slot so Row 3 can now prefetch.
    firstPending.reject(new Error('Network down'))
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    fireEvent.pointerEnter(screen.getByRole('button', { name: 'Row 3' }))
    await act(() => vi.advanceTimersByTimeAsync(ROW_PREFETCH_INTENT_MS + 10))
    expect(bridge.api.readChangeRequest).toHaveBeenCalledWith(
      { url: 'https://github.com/acme/widgets/pull/3' },
      'detail',
    )
  })

  it('cancels a pending timer when selected becomes true or url changes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    bridge.api.readChangeRequest.mockResolvedValue({})
    const client = createRendererQueryClient()
    const { rerender } = render(
      <QueryClientProvider client={client}>
        <RowHarness label="Row A" url="https://github.com/acme/widgets/pull/10" selected={false} />
      </QueryClientProvider>,
    )

    // Hover Row A, then select it before 100 ms elapses -> timer cancelled, zero calls.
    fireEvent.pointerEnter(screen.getByRole('button', { name: 'Row A' }))
    await act(() => vi.advanceTimersByTimeAsync(ROW_PREFETCH_INTENT_MS - 30))
    rerender(
      <QueryClientProvider client={client}>
        <RowHarness label="Row A" url="https://github.com/acme/widgets/pull/10" selected={true} />
      </QueryClientProvider>,
    )
    await act(() => vi.advanceTimersByTimeAsync(ROW_PREFETCH_INTENT_MS * 2))
    expect(bridge.api.readChangeRequest).not.toHaveBeenCalled()

    // Hover while unselected, then swap url before 100 ms elapses -> old url timer cancelled.
    rerender(
      <QueryClientProvider client={client}>
        <RowHarness label="Row A" url="https://github.com/acme/widgets/pull/10" selected={false} />
      </QueryClientProvider>,
    )
    fireEvent.pointerEnter(screen.getByRole('button', { name: 'Row A' }))
    await act(() => vi.advanceTimersByTimeAsync(ROW_PREFETCH_INTENT_MS - 30))
    rerender(
      <QueryClientProvider client={client}>
        <RowHarness label="Row A" url="https://github.com/acme/widgets/pull/11" selected={false} />
      </QueryClientProvider>,
    )
    await act(() => vi.advanceTimersByTimeAsync(ROW_PREFETCH_INTENT_MS * 2))
    expect(bridge.api.readChangeRequest).not.toHaveBeenCalled()
  })
})
