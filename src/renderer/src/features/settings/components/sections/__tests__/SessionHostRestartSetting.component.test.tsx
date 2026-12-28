import type { StaleSessionHostState } from '@shared/types/session-host-restart'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { GeneralSection } from '../GeneralSection'
import { SessionHostRestartSetting } from '../SessionHostRestartSetting'

const mocks = vi.hoisted(() => ({
  state: { stale: false, restart: { state: 'idle' } } satisfies StaleSessionHostState,
  listeners: new Set<(state: StaleSessionHostState) => void>(),
  restart: vi.fn(async () => undefined),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    getStaleSessionHost: async () => mocks.state,
    onStaleSessionHostChanged: (listener: (state: StaleSessionHostState) => void) => {
      mocks.listeners.add(listener)
      return () => mocks.listeners.delete(listener)
    },
    restartSessionHost: () => mocks.restart(),
  }),
}))

vi.mock('../AgentAccessSection', () => ({ AgentAccessSection: () => null }))

function publish(state: StaleSessionHostState) {
  act(() => {
    for (const listener of mocks.listeners) listener(state)
  })
}

/* #707: Settings > General is where Windows and Linux, which have no app menu, restart the Host. */
describe('SessionHostRestartSetting', () => {
  beforeEach(() => {
    mocks.listeners.clear()
    mocks.restart.mockClear()
  })

  it('restarts the Host once, however often the button is pressed while it restarts', async () => {
    const user = userEvent.setup()
    render(<SessionHostRestartSetting />)
    await user.click(screen.getByRole('button', { name: 'Restart' }))
    expect(mocks.restart).toHaveBeenCalledOnce()

    publish({ stale: false, restart: { state: 'restarting' } })
    await user.click(screen.getByRole('button', { name: 'Restarting…' }))
    expect(mocks.restart).toHaveBeenCalledOnce()
  })

  it.each([
    [
      'a stale Host',
      { stale: true, restart: { state: 'idle' } },
      'still belongs to a login that ended',
    ],
    [
      'a failed restart, with what to do next',
      { stale: true, restart: { state: 'failed', message: 'It was not ended. Try again.' } },
      'It was not ended. Try again.',
    ],
    [
      'a finished restart',
      { stale: false, restart: { state: 'restarted', message: 'Session Host restarted.' } },
      'Session Host restarted.',
    ],
  ] satisfies readonly [string, StaleSessionHostState, string][])(
    'says %s',
    async (_name, state, text) => {
      render(<SessionHostRestartSetting />)
      publish(state)
      expect(await screen.findByText(text, { exact: false })).toBeInTheDocument()
    },
  )

  // Issue #735 adds Usage limits under Context compaction, so the Session Host group goes last.
  it('is the last group of Settings > General', async () => {
    renderWithQueryClient(<GeneralSection />)
    const headings = await screen.findAllByRole('heading', { level: 3 })
    expect(headings.at(-1)).toHaveTextContent('Session Host')
  })
})
