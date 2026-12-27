import type { SessionHostConnectionState } from '@shared/types/session-host-connection'
import type { StaleSessionHostState } from '@shared/types/session-host-restart'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SessionHostNotice } from '../SessionHostNotice'
import {
  SESSION_HOST_UNREACHABLE_MESSAGE,
  SESSION_HOST_UNREACHABLE_NOTICE_DELAY_MS,
} from '../SessionHostUnreachableNotice'
import { STALE_SESSION_HOST_MESSAGE } from '../StaleSessionHostNotice'

const NOT_STALE: StaleSessionHostState = { stale: false, restart: { state: 'idle' } }

const mocks = vi.hoisted(() => {
  const state: {
    current: SessionHostConnectionState
    stale: StaleSessionHostState
    readonly listeners: Set<(state: SessionHostConnectionState) => void>
    readonly staleListeners: Set<(state: StaleSessionHostState) => void>
    readonly restart: ReturnType<typeof vi.fn<() => Promise<undefined>>>
  } = {
    current: { status: 'connected' },
    stale: { stale: false, restart: { state: 'idle' } },
    listeners: new Set(),
    staleListeners: new Set(),
    restart: vi.fn(async () => undefined),
  }
  return state
})

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    getSessionHostConnection: async () => mocks.current,
    onSessionHostConnectionChanged: (listener: (state: SessionHostConnectionState) => void) => {
      mocks.listeners.add(listener)
      return () => mocks.listeners.delete(listener)
    },
    getStaleSessionHost: async () => mocks.stale,
    onStaleSessionHostChanged: (listener: (state: StaleSessionHostState) => void) => {
      mocks.staleListeners.add(listener)
      return () => mocks.staleListeners.delete(listener)
    },
    restartSessionHost: () => mocks.restart(),
  }),
}))

const NOW = 1_800_000_000_000

function publish(state: SessionHostConnectionState) {
  mocks.current = state
  act(() => {
    for (const listener of mocks.listeners) listener(state)
  })
}

function publishStale(state: StaleSessionHostState) {
  mocks.stale = state
  act(() => {
    for (const listener of mocks.staleListeners) listener(state)
  })
}

async function advance(milliseconds: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(milliseconds)
  })
}

const notice = () => screen.queryByRole('region', { name: 'Session Host connection' })
const staleNotice = () => screen.queryByRole('region', { name: 'Session Host login' })

/*
 * QA round 5 of #599: with the ownership lock held for two minutes, the window showed no sign that
 * its Session Host was gone. The banner says so after 5 s, and a quick Host restart shows nothing.
 */
describe('SessionHostNotice, unreachable', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW })
    mocks.current = { status: 'connected' }
    mocks.stale = NOT_STALE
    mocks.listeners.clear()
    mocks.staleListeners.clear()
  })
  afterEach(() => vi.useRealTimers())

  it('says the Host is unreachable only once that has lasted 5 s, and goes when it answers', async () => {
    render(<SessionHostNotice placement="top" />)
    await advance(0)
    expect(notice()).not.toBeInTheDocument()

    publish({ status: 'unreachable', since: Date.now() })
    await advance(SESSION_HOST_UNREACHABLE_NOTICE_DELAY_MS - 1)
    expect(notice()).not.toBeInTheDocument()
    await advance(1)
    expect(notice()).toHaveTextContent(SESSION_HOST_UNREACHABLE_MESSAGE)
    expect(screen.getByRole('status')).toHaveTextContent(SESSION_HOST_UNREACHABLE_MESSAGE)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()

    publish({ status: 'connected' })
    expect(notice()).not.toBeInTheDocument()
  })

  it('shows nothing for a Host that restarts within the delay', async () => {
    render(<SessionHostNotice placement="top" />)
    publish({ status: 'unreachable', since: Date.now() })
    await advance(800)
    publish({ status: 'connected' })
    await advance(SESSION_HOST_UNREACHABLE_NOTICE_DELAY_MS)
    expect(notice()).not.toBeInTheDocument()
  })

  it('shows at once in a window opened during an outage that began earlier', async () => {
    mocks.current = {
      status: 'unreachable',
      since: NOW - SESSION_HOST_UNREACHABLE_NOTICE_DELAY_MS - 1_000,
    }
    render(<SessionHostNotice placement="bottom" />)
    // The read settles, then the notice's timer, already due, fires.
    await advance(0)
    await advance(0)
    expect(notice()).toHaveTextContent(SESSION_HOST_UNREACHABLE_MESSAGE)
    expect(notice()).toHaveClass('border-t')
  })
})

/* #707: a Host whose macOS login ended broke git, GitHub and accounts, and nothing said why. */
describe('SessionHostNotice, stale', () => {
  beforeEach(() => {
    mocks.current = { status: 'connected' }
    mocks.stale = NOT_STALE
    mocks.listeners.clear()
    mocks.staleListeners.clear()
    mocks.restart.mockClear()
  })

  it('says a stale Host is stale in the live region, read by a window that mounts later', async () => {
    mocks.stale = { stale: true, restart: { state: 'idle' } }
    render(<SessionHostNotice placement="top" />)
    expect(await screen.findByRole('region', { name: 'Session Host login' })).toHaveTextContent(
      STALE_SESSION_HOST_MESSAGE,
    )
    expect(screen.getByRole('status')).toHaveTextContent(STALE_SESSION_HOST_MESSAGE)
    expect(staleNotice()).toHaveClass('border-b')

    publishStale(NOT_STALE)
    expect(staleNotice()).not.toBeInTheDocument()
  })

  it('restarts once, shows the restart under way, then says why it failed', async () => {
    const user = userEvent.setup()
    render(<SessionHostNotice placement="bottom" />)
    publishStale({ stale: true, restart: { state: 'idle' } })
    await user.click(await screen.findByRole('button', { name: 'Restart Session Host' }))
    expect(mocks.restart).toHaveBeenCalledOnce()

    publishStale({ stale: true, restart: { state: 'restarting' } })
    const busy = screen.getByRole('button', { name: 'Restarting Session Host…' })
    expect(busy).toHaveAttribute('aria-busy', 'true')
    await user.click(busy)
    expect(mocks.restart).toHaveBeenCalledOnce()

    const message = 'The Session Host that answers after the restart is still the old one.'
    publishStale({ stale: true, restart: { state: 'failed', message } })
    expect(screen.getByRole('alert')).toHaveTextContent(message)
    expect(screen.getByRole('button', { name: 'Restart Session Host' })).toBeEnabled()
  })

  it('shows only the unreachable notice while the window cannot reach its Host', async () => {
    mocks.stale = { stale: true, restart: { state: 'idle' } }
    render(<SessionHostNotice placement="top" />)
    expect(await screen.findByRole('region', { name: 'Session Host login' })).toBeInTheDocument()
    vi.useFakeTimers({ now: NOW })
    try {
      publish({ status: 'unreachable', since: Date.now() })
      await advance(SESSION_HOST_UNREACHABLE_NOTICE_DELAY_MS)
      expect(notice()).toBeInTheDocument()
      expect(staleNotice()).not.toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })
})
