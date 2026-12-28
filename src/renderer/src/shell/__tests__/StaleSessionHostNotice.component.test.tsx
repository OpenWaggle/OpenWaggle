import type { StaleSessionHostState } from '@shared/types/session-host-restart'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { STALE_SESSION_HOST_MESSAGE } from '../StaleSessionHostCard'
import { StaleSessionHostNotice } from '../StaleSessionHostNotice'

const NOT_STALE: StaleSessionHostState = { stale: false, restart: { state: 'idle' } }
const STALE: StaleSessionHostState = { stale: true, restart: { state: 'idle' } }

const mocks = vi.hoisted(() => {
  const state: {
    stale: StaleSessionHostState
    readonly listeners: Set<(state: StaleSessionHostState) => void>
    readonly restart: ReturnType<typeof vi.fn<() => Promise<undefined>>>
  } = {
    stale: { stale: false, restart: { state: 'idle' } },
    listeners: new Set(),
    restart: vi.fn(async () => undefined),
  }
  return state
})

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    getStaleSessionHost: async () => mocks.stale,
    onStaleSessionHostChanged: (listener: (state: StaleSessionHostState) => void) => {
      mocks.listeners.add(listener)
      return () => mocks.listeners.delete(listener)
    },
    restartSessionHost: () => mocks.restart(),
  }),
}))

function publish(state: StaleSessionHostState) {
  mocks.stale = state
  act(() => {
    for (const listener of mocks.listeners) listener(state)
  })
}

const CARD = { name: 'Session Host login' }

/* #707: a Host whose macOS login ended broke git, GitHub and accounts, and nothing said why. */
describe('StaleSessionHostNotice', () => {
  beforeEach(() => {
    mocks.stale = NOT_STALE
    mocks.listeners.clear()
    mocks.restart.mockClear()
  })

  it('says a stale Host is stale in the live region, read by a window that mounts later', async () => {
    mocks.stale = STALE
    render(<StaleSessionHostNotice />)
    expect(await screen.findByRole('region', CARD)).toHaveTextContent(STALE_SESSION_HOST_MESSAGE)
    expect(screen.getByRole('status')).toHaveTextContent(STALE_SESSION_HOST_MESSAGE)

    publish(NOT_STALE)
    expect(screen.queryByRole('region', CARD)).not.toBeInTheDocument()
  })

  it('restarts once, shows the restart under way, then says why it failed', async () => {
    const user = userEvent.setup()
    render(<StaleSessionHostNotice />)
    publish(STALE)
    await user.click(await screen.findByRole('button', { name: 'Restart Session Host' }))
    expect(mocks.restart).toHaveBeenCalledOnce()

    publish({ stale: true, restart: { state: 'restarting' } })
    const busy = screen.getByRole('button', { name: 'Restarting Session Host…' })
    expect(busy).toHaveAttribute('aria-busy', 'true')
    await user.click(busy)
    expect(mocks.restart).toHaveBeenCalledOnce()

    const message = 'The Session Host that answers after the restart is still the old one.'
    publish({ stale: true, restart: { state: 'failed', message } })
    expect(screen.getByRole('alert')).toHaveTextContent(message)
    expect(screen.getByRole('button', { name: 'Restart Session Host' })).toBeEnabled()
  })

  it('stays closed for the Host it was closed for, and comes back for the next stale one', async () => {
    const user = userEvent.setup()
    render(<StaleSessionHostNotice />)
    publish(STALE)
    const close = await screen.findByRole('button', { name: 'Dismiss notification' })
    // The app's tooltip is drawn from the title.
    expect(close).toHaveAttribute('title', 'Dismiss notification')
    await user.click(close)
    publish({ stale: true, restart: { state: 'restarting' } })
    expect(screen.queryByRole('region', CARD)).not.toBeInTheDocument()

    publish(NOT_STALE)
    publish(STALE)
    expect(await screen.findByRole('region', CARD)).toBeInTheDocument()
  })

  it('gives focus back when it is closed, and when a restart takes it away', async () => {
    const user = userEvent.setup()
    render(
      <>
        <input aria-label="Message" />
        <StaleSessionHostNotice />
      </>,
    )
    const message = screen.getByRole('textbox', { name: 'Message' })
    publish(STALE)
    await screen.findByRole('region', CARD)
    await user.click(message)
    // The action comes before the close button.
    await user.tab()
    expect(screen.getByRole('button', { name: 'Restart Session Host' })).toHaveFocus()
    publish(NOT_STALE)
    expect(message).toHaveFocus()

    publish(STALE)
    await screen.findByRole('region', CARD)
    await user.tab()
    await user.tab()
    expect(screen.getByRole('button', { name: 'Dismiss notification' })).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(screen.queryByRole('region', CARD)).not.toBeInTheDocument()
    expect(message).toHaveFocus()
  })

  it('gives no focus back to a control the person left before', async () => {
    const user = userEvent.setup()
    render(
      <>
        <input aria-label="Message" />
        <StaleSessionHostNotice />
        <input aria-label="Search" />
      </>,
    )
    publish(STALE)
    const region = await screen.findByRole('region', CARD)
    await user.click(screen.getByRole('textbox', { name: 'Message' }))
    await user.tab()
    await user.click(screen.getByRole('textbox', { name: 'Search' }))
    act(() => screen.getByRole('textbox', { name: 'Search' }).blur())
    await user.click(within(region).getByRole('button', { name: 'Dismiss notification' }))
    expect(region).not.toBeInTheDocument()
    expect(document.body).toHaveFocus()
  })
})
