import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SidebarPageHeaderSlotContext } from '@/shared/ui/SidebarPageHeaderSlot'
import { useUIStore } from '@/shell/ui-store'
import type { PullRequestLists } from '../../hooks/usePullRequestLists'
import { NO_FILTERS } from '../../lib/pull-request-filters'
import { PullRequestsHeaderControls } from '../PullRequestsHeaderControls'
import { NO_SYNCED_COPIES } from '../../lib/pull-request-synced-rows'

const { refreshLists, refreshRequest, figureState } = vi.hoisted(() => {
  const state: {
    figure: {
      readonly hosts: readonly { readonly host: string; readonly provider: 'github' | 'gitlab' }[]
    } | null
  } = { figure: null }
  return {
    refreshLists: vi.fn<() => Promise<void>>(),
    refreshRequest: vi.fn<(url: string) => Promise<void>>(),
    figureState: state,
  }
})

vi.mock('@/queries/change-request-page', () => ({
  useChangeRequestFigure: () => ({ figure: figureState.figure, error: null }),
}))
vi.mock('@/queries/change-request-refresh', () => ({
  useRefreshChangeRequestLists: () => refreshLists,
  useRefreshChangeRequest: () => refreshRequest,
}))

const URL_OPEN = 'https://github.com/octo/app/pull/7'
const read = {
  result: null,
  refreshing: false,
  error: null,
  readAt: 0,
  pendingHosts: [],
  cachedAt: null,
}
const LISTS: PullRequestLists = {
  review: read,
  mine: read,
  involved: read,
  copies: NO_SYNCED_COPIES,
  choice: NO_FILTERS,
  filters: {},
  refreshing: false,
  refresh: () => {},
}

/** A promise and the hands that settle it, so a test can hold a read open. */
function pending() {
  const hands: { resolve: () => void; reject: (error: Error) => void } = {
    resolve: () => {},
    reject: () => {},
  }
  const promise = new Promise<void>((resolve, reject) => {
    hands.resolve = resolve
    hands.reject = reject
  })
  return { promise, ...hands }
}

function renderControls(selected: string | null) {
  const slot = document.createElement('div')
  document.body.append(slot)
  render(
    <SidebarPageHeaderSlotContext value={slot}>
      <PullRequestsHeaderControls lists={LISTS} selected={selected} />
    </SidebarPageHeaderSlotContext>,
  )
}

describe("the page's Refresh", () => {
  beforeEach(() => {
    refreshLists.mockReset()
    refreshRequest.mockReset()
    figureState.figure = null
    useUIStore.setState({ toastData: null, toastMessage: null })
  })

  it('reads the lists and the open request again, busy until both settle', async () => {
    const lists = pending()
    const request = pending()
    refreshLists.mockReturnValue(lists.promise)
    refreshRequest.mockReturnValue(request.promise)
    renderControls(URL_OPEN)

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    expect(refreshLists).toHaveBeenCalledTimes(1)
    expect(refreshRequest).toHaveBeenCalledWith(URL_OPEN)

    await act(async () => lists.resolve())
    const button = screen.getByRole('button', { name: 'Refreshing' })
    expect(button).toHaveAttribute('aria-busy', 'true')
    // A press while it runs starts nothing more.
    fireEvent.click(button)
    expect(refreshLists).toHaveBeenCalledTimes(1)

    await act(async () => request.resolve())
    expect(screen.getByRole('button', { name: 'Refresh' })).toHaveAttribute('aria-busy', 'false')
    expect(useUIStore.getState().toastData).toBeNull()
  })

  it('reads only the lists when no request is open', async () => {
    refreshLists.mockResolvedValue()
    renderControls(null)

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Refresh' })))

    expect(refreshLists).toHaveBeenCalledTimes(1)
    expect(refreshRequest).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeTruthy()
  })

  it('says a refresh failed, and is ready to try again', async () => {
    refreshLists.mockResolvedValue()
    refreshRequest.mockRejectedValue(
      new Error("Error invoking remote method 'x': Error: the Host is gone"),
    )
    renderControls(URL_OPEN)

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Refresh' })))

    expect(useUIStore.getState().toastData).toMatchObject({
      message: 'Refresh failed: the Host is gone',
      variant: 'error',
    })
    expect(screen.getByRole('button', { name: 'Refresh' })).toHaveAttribute('aria-busy', 'false')
  })

  it('keeps the Refresh icon spinning briefly when a refresh settles immediately', async () => {
    vi.useFakeTimers()
    try {
      refreshLists.mockResolvedValue()
      renderControls(null)

      await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Refresh' })))

      const button = screen.getByRole('button', { name: 'Refresh' })
      expect(button.querySelector('svg')).toHaveClass('animate-spin')

      await act(async () => {
        vi.advanceTimersByTime(650)
      })
      expect(button.querySelector('svg')).not.toHaveClass('animate-spin')
    } finally {
      vi.useRealTimers()
    }
  })

  it('opens the Hosts menu in the top layer so the overflow-hidden header does not clip it', () => {
    figureState.figure = {
      hosts: [
        { host: 'github.com', provider: 'github' },
        { host: 'gitlab.example.test', provider: 'gitlab' },
      ],
    }
    renderControls(null)

    fireEvent.click(screen.getByRole('button', { name: 'All hosts' }))

    const menu = screen.getByRole('menu', { name: 'Hosts' })
    expect(menu).toHaveAttribute('popover', 'manual')
  })
})
