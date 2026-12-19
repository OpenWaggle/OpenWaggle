import type { SessionHostConnectionState } from '@shared/types/session-host-connection'
import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  SESSION_HOST_UNREACHABLE_MESSAGE,
  SESSION_HOST_UNREACHABLE_NOTICE_DELAY_MS,
  SessionHostUnreachableNotice,
} from '../SessionHostUnreachableNotice'

const mocks = vi.hoisted(() => {
  const state: {
    current: SessionHostConnectionState
    readonly listeners: Set<(state: SessionHostConnectionState) => void>
  } = { current: { status: 'connected' }, listeners: new Set() }
  return state
})

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    getSessionHostConnection: async () => mocks.current,
    onSessionHostConnectionChanged: (listener: (state: SessionHostConnectionState) => void) => {
      mocks.listeners.add(listener)
      return () => mocks.listeners.delete(listener)
    },
  }),
}))

const NOW = 1_800_000_000_000

function publish(state: SessionHostConnectionState) {
  mocks.current = state
  act(() => {
    for (const listener of mocks.listeners) listener(state)
  })
}

async function advance(milliseconds: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(milliseconds)
  })
}

const notice = () => screen.queryByRole('region', { name: 'Session Host connection' })

/*
 * QA round 5 of #599: with the ownership lock held for two minutes, the window showed no sign that
 * its Session Host was gone. The banner says so after 5 s, and a quick Host restart shows nothing.
 */
describe('SessionHostUnreachableNotice', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW })
    mocks.current = { status: 'connected' }
    mocks.listeners.clear()
  })
  afterEach(() => vi.useRealTimers())

  it('says the Host is unreachable only once that has lasted 5 s, and goes when it answers', async () => {
    render(<SessionHostUnreachableNotice placement="top" />)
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
    render(<SessionHostUnreachableNotice placement="top" />)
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
    render(<SessionHostUnreachableNotice placement="bottom" />)
    // The read settles, then the notice's timer, already due, fires.
    await advance(0)
    await advance(0)
    expect(notice()).toHaveTextContent(SESSION_HOST_UNREACHABLE_MESSAGE)
    expect(notice()).toHaveClass('border-t')
  })
})
