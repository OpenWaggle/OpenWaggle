import type { TerminalPaneEventPayload } from '@shared/types/terminal'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { attachResult } from './terminal-attach-result'
import {
  getTerminalPaneMocks,
  OWNER,
  renderPane,
  resetTerminalPaneHarness,
  TERMINAL_ID,
} from './terminal-pane-test-harness'

const mocks = getTerminalPaneMocks()

function sendEvent(event: TerminalPaneEventPayload['event']) {
  act(() => mocks.getEventHandler()?.({ ownerKey: OWNER, terminalId: TERMINAL_ID, event }))
}

const settleOpens = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20))
  })

/** Retries the error the pane shows and waits until the restarted shell replaced it. */
async function retry(error: RegExp) {
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
  await waitFor(() => expect(mocks.restartTerminal).toHaveBeenCalledOnce())
  await waitFor(() => expect(screen.queryByText(error)).toBeNull())
}

/** The Session Host restarted under the pane: the reattach finds the scrollback but no shell. */
async function reattachFindsNoShell(opens: number) {
  mocks.openTerminal.mockResolvedValueOnce({ ...attachResult(), history: 'gone$ ', running: false })
  sendEvent({ type: 'reattach-required' })
  await waitFor(() => expect(mocks.openTerminal).toHaveBeenCalledTimes(opens))
  await settleOpens()
}

// Once something replaced a failed open's error (Retry, or a reattach that found the shell), that
// error no longer describes the pane: a later reattach that finds no shell draws its answer.
describe('TerminalPane reattach after a failed open was replaced', () => {
  beforeEach(resetTerminalPaneHarness)

  it('shows the shell ended when the first open failed and Retry started a shell', async () => {
    mocks.openTerminal.mockRejectedValueOnce(
      new Error('OpenWaggle is restarting its Session Host.'),
    )
    renderPane()
    await waitFor(() => expect(screen.queryByText(/restarting its Session Host/)).not.toBeNull())
    await retry(/restarting its Session Host/)

    await reattachFindsNoShell(2)

    expect(screen.queryByText(/Shell exited/)).not.toBeNull()
    expect(screen.getByRole('button', { name: /Restart/ })).toBeTruthy()
  })

  it('shows the shell ended when a reattach failed and Retry started a shell', async () => {
    renderPane()
    await waitFor(() => expect(mocks.openTerminal).toHaveBeenCalledOnce())
    await settleOpens()
    mocks.openTerminal.mockRejectedValueOnce(new Error('The Session Host connection closed.'))
    sendEvent({ type: 'reattach-required' })
    await waitFor(() => expect(screen.queryByText(/connection closed/)).not.toBeNull())
    await retry(/connection closed/)

    await reattachFindsNoShell(3)

    expect(screen.queryByText(/Shell exited/)).not.toBeNull()
    expect(screen.getByRole('button', { name: /Restart/ })).toBeTruthy()
  })

  it('shows the shell ended when a reattach found the shell after the first open failed', async () => {
    mocks.openTerminal.mockRejectedValueOnce(
      new Error('OpenWaggle is restarting its Session Host.'),
    )
    renderPane()
    await waitFor(() => expect(screen.queryByText(/restarting its Session Host/)).not.toBeNull())
    mocks.openTerminal.mockResolvedValueOnce(attachResult())
    sendEvent({ type: 'reattach-required' })
    await waitFor(() => expect(screen.queryByText(/restarting its Session Host/)).toBeNull())

    await reattachFindsNoShell(3)

    expect(screen.queryByText(/Shell exited/)).not.toBeNull()
  })

  it('draws the reattach answer when Retry found the working path missing', async () => {
    mocks.openTerminal.mockRejectedValueOnce(
      new Error('OpenWaggle is restarting its Session Host.'),
    )
    mocks.restartTerminal.mockResolvedValueOnce({
      ...attachResult(),
      running: false,
      cwdMissing: true,
    })
    renderPane()
    await waitFor(() => expect(screen.queryByText(/restarting its Session Host/)).not.toBeNull())
    await retry(/restarting its Session Host/)
    mocks.openTerminal.mockResolvedValueOnce({
      ...attachResult(),
      history: 'still gone$ ',
      running: false,
      cwdMissing: true,
    })

    sendEvent({ type: 'reattach-required' })
    await waitFor(() => expect(mocks.openTerminal).toHaveBeenCalledTimes(2))
    await settleOpens()

    const drew = mocks.terminalInstances[0]?.write.mock.calls.map(([data]) => data).join('')
    expect(drew).toContain('still gone$ ')
    expect(screen.queryByText('Working path no longer exists')).not.toBeNull()
  })
})
