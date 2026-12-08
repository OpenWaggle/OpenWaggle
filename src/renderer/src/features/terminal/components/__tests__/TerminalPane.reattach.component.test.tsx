import type { TerminalPaneEventPayload, TerminalWriteResult } from '@shared/types/terminal'
import { act, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { runtimeKeyOf } from '../../lib/terminal-owner'
import { useTerminalStore } from '../../state/terminal-store'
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

/** Lets a reattach that was (or was not) started settle. */
const settleOpens = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20))
  })

// The desktop app reconnected to the Session Host, which dropped this pane's attachment with the
// old connection (ADR 0079): the pane opens its terminal again and redraws it from the snapshot.
describe('TerminalPane reattach after a Session Host reconnect', () => {
  beforeEach(resetTerminalPaneHarness)

  it('opens the terminal again and redraws its scrollback from the snapshot', async () => {
    mocks.openTerminal.mockResolvedValueOnce({ ...attachResult(), history: 'before$ ' })
    renderPane()
    await waitFor(() => expect(mocks.openTerminal).toHaveBeenCalledOnce())
    const term = mocks.terminalInstances[0]
    if (term === undefined) throw new Error('Expected an xterm instance')
    mocks.openTerminal.mockResolvedValueOnce({
      ...attachResult(),
      history: 'before$ after$ ',
      outputBytes: 15,
    })

    act(() =>
      mocks.getEventHandler()?.({
        ownerKey: OWNER,
        terminalId: TERMINAL_ID,
        event: { type: 'reattach-required' },
      }),
    )

    await waitFor(() => expect(mocks.openTerminal).toHaveBeenCalledTimes(2))
    expect(mocks.openTerminal).toHaveBeenLastCalledWith(
      expect.objectContaining({ ownerKey: OWNER, terminalId: TERMINAL_ID }),
    )
    // The pane clears what it drew (a terminal reset) before it draws the snapshot again.
    const RESET = '\x1bc'
    await waitFor(() =>
      expect(term.write.mock.calls.map(([data]) => data).join('')).toContain(
        `${RESET}before$ after$ `,
      ),
    )
  })

  it('only attaches on a reattach, and shows the shell ended when the Host no longer runs it', async () => {
    mocks.openTerminal.mockResolvedValueOnce(attachResult())
    renderPane()
    await waitFor(() => expect(mocks.openTerminal).toHaveBeenCalledOnce())
    expect(mocks.openTerminal.mock.calls[0]?.[0]).not.toHaveProperty('attachOnly')
    // The Session Host restarted under the pane: it has the scrollback but no shell.
    mocks.openTerminal.mockResolvedValueOnce({
      ...attachResult(),
      history: 'before the stop$ ',
      running: false,
    })

    sendEvent({ type: 'reattach-required' })

    await waitFor(() => expect(mocks.openTerminal).toHaveBeenCalledTimes(2))
    expect(mocks.openTerminal).toHaveBeenLastCalledWith(
      expect.objectContaining({ ownerKey: OWNER, terminalId: TERMINAL_ID, attachOnly: true }),
    )
    await waitFor(() => expect(screen.queryByText(/Shell exited/)).not.toBeNull())
    expect(screen.getByRole('button', { name: /Restart/ })).toBeTruthy()
    const drew = mocks.terminalInstances[0]?.write.mock.calls.map(([data]) => data).join('')
    expect(drew).toContain('before the stop$ ')
  })

  it('reattaches when typing finds the shell gone, and shows it ended instead of an older view', async () => {
    mocks.openTerminal.mockResolvedValueOnce(attachResult())
    renderPane()
    await waitFor(() => expect(mocks.openTerminal).toHaveBeenCalledOnce())
    // The Session Host restarted under a pane the app did not ask to reattach.
    mocks.writeTerminal.mockImplementation(
      async (_owner: string, _terminalId: string, _data: string, identity: unknown) => ({
        status: 'rejected' as const,
        acceptedBytes: 0,
        reason: 'terminal-not-open' as const,
        identity,
      }),
    )
    mocks.openTerminal.mockResolvedValueOnce({ ...attachResult(), running: false })

    act(() => mocks.emitInput('ls\r'))

    await waitFor(() => expect(mocks.openTerminal).toHaveBeenCalledTimes(2))
    expect(mocks.openTerminal).toHaveBeenLastCalledWith(
      expect.objectContaining({ attachOnly: true }),
    )
    await waitFor(() => expect(screen.queryByText(/Shell exited/)).not.toBeNull())
    expect(screen.queryByText(/older view/)).toBeNull()
  })

  it('ignores a reattach request for another terminal', async () => {
    mocks.openTerminal.mockResolvedValueOnce(attachResult())
    renderPane()
    await waitFor(() => expect(mocks.openTerminal).toHaveBeenCalledOnce())

    act(() =>
      mocks.getEventHandler()?.({
        ownerKey: OWNER,
        terminalId: 'other',
        event: { type: 'reattach-required' },
      }),
    )

    expect(mocks.openTerminal).toHaveBeenCalledOnce()
  })

  it('does not start a new shell behind the banner of a shell that exited', async () => {
    mocks.openTerminal.mockResolvedValueOnce(attachResult())
    renderPane()
    await waitFor(() => expect(mocks.openTerminal).toHaveBeenCalledOnce())
    sendEvent({ type: 'exited', exitCode: 3 })
    await waitFor(() => expect(screen.queryByText(/Shell exited/)).not.toBeNull())

    sendEvent({ type: 'reattach-required' })
    await settleOpens()

    expect(mocks.openTerminal).toHaveBeenCalledOnce()
    expect(screen.queryByText(/Shell exited/)).not.toBeNull()
  })

  it('does not start a new shell behind the banner of a closed terminal', async () => {
    mocks.openTerminal.mockResolvedValueOnce(attachResult())
    renderPane()
    await waitFor(() => expect(mocks.openTerminal).toHaveBeenCalledOnce())
    sendEvent({ type: 'closed' })
    await waitFor(() => expect(screen.queryByText(/Shell stopped/)).not.toBeNull())

    sendEvent({ type: 'reattach-required' })
    await settleOpens()

    expect(mocks.openTerminal).toHaveBeenCalledOnce()
    expect(screen.queryByText(/Shell stopped/)).not.toBeNull()
  })

  it('clears the error of a failed first open once the reattach finds the shell running', async () => {
    mocks.openTerminal.mockRejectedValueOnce(
      new Error('The Session Host connection closed before "terminal:open" was answered.'),
    )
    renderPane()
    await waitFor(() => expect(screen.queryByText(/connection closed/)).not.toBeNull())
    mocks.openTerminal.mockResolvedValueOnce({ ...attachResult(), history: 'live$ ' })

    sendEvent({ type: 'reattach-required' })

    await waitFor(() => expect(mocks.openTerminal).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.queryByText(/connection closed/)).toBeNull())
    const drew = mocks.terminalInstances[0]?.write.mock.calls.map(([data]) => data).join('')
    expect(drew).toContain('live$ ')
    // Nothing asks to restart the shell the reattach found.
    expect(mocks.restartTerminal).not.toHaveBeenCalled()
  })
  it('keeps the failed first open with Retry when the reattach finds no shell', async () => {
    mocks.openTerminal.mockRejectedValueOnce(
      new Error(
        'OpenWaggle is restarting its Session Host. Open the terminal again once it is back.',
      ),
    )
    renderPane()
    await waitFor(() => expect(screen.queryByText(/restarting its Session Host/)).not.toBeNull())
    mocks.openTerminal.mockResolvedValueOnce({ ...attachResult(), running: false })

    sendEvent({ type: 'reattach-required' })
    await waitFor(() => expect(mocks.openTerminal).toHaveBeenCalledTimes(2))
    await settleOpens()

    // The pane never ran a shell, so there is no exit to show: it still offers to open one.
    expect(screen.queryByText(/Shell exited/)).toBeNull()
    expect(screen.queryByText(/restarting its Session Host/)).not.toBeNull()
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
    expect(useTerminalStore.getState().exits[runtimeKeyOf(OWNER, TERMINAL_ID)]).toBeUndefined()
    // Nor did a shell end behind the error: the next reattach looks again.
    mocks.openTerminal.mockResolvedValueOnce(attachResult())
    sendEvent({ type: 'reattach-required' })
    await waitFor(() => expect(mocks.openTerminal).toHaveBeenCalledTimes(3))
  })

  // The pane mounted while the machine connection was down: its first open waits for the
  // reconnect, and the reconnect's reattach supersedes it before it answers.
  it('shows the missing working path when the reattach supersedes a first open still in flight', async () => {
    const missing = { ...attachResult(), running: false, cwdMissing: true }
    const first = Promise.withResolvers<typeof missing>()
    mocks.openTerminal.mockReturnValueOnce(first.promise)
    renderPane()
    await waitFor(() => expect(mocks.openTerminal).toHaveBeenCalledOnce())
    mocks.openTerminal.mockResolvedValueOnce(missing)

    sendEvent({ type: 'reattach-required' })
    await waitFor(() => expect(mocks.openTerminal).toHaveBeenCalledTimes(2))
    await act(async () => {
      first.resolve(missing)
      await first.promise
    })
    await settleOpens()

    expect(screen.queryByText('Working path no longer exists')).not.toBeNull()
  })

  // Over one connection the refusal comes back before the reattach's answer; the other order is
  // the reattach's answer racing ahead.
  it.each([
    ['the refusal', 'the reattach answer'],
    ['the reattach answer', 'the refusal'],
  ])(
    'shows the shell ended when the reattach supersedes a first open the Host refuses (%s first)',
    async (firstSettled) => {
      const first = Promise.withResolvers<ReturnType<typeof attachResult>>()
      const reattached = Promise.withResolvers<ReturnType<typeof attachResult>>()
      mocks.openTerminal.mockReturnValueOnce(first.promise)
      renderPane()
      await waitFor(() => expect(mocks.openTerminal).toHaveBeenCalledOnce())
      mocks.openTerminal.mockReturnValueOnce(reattached.promise)
      sendEvent({ type: 'reattach-required' })
      await waitFor(() => expect(mocks.openTerminal).toHaveBeenCalledTimes(2))

      const refuse = () =>
        act(async () => {
          first.reject(new Error('The Session Host is stopping and starts no new shell.'))
          await first.promise.catch(() => undefined)
        })
      const answer = () =>
        act(async () => {
          reattached.resolve({ ...attachResult(), running: false })
          await reattached.promise
        })
      if (firstSettled === 'the refusal') {
        await refuse()
        await answer()
      } else {
        await answer()
        await refuse()
      }
      await settleOpens()

      expect(screen.queryByText(/stopping and starts no new shell/)).toBeNull()
      expect(screen.queryByText(/Shell exited/)).not.toBeNull()
      expect(screen.getByRole('button', { name: /Restart/ })).toBeTruthy()
    },
  )

  it('mounts again after a keystroke found the shell gone once the pane was unmounted', async () => {
    const write = Promise.withResolvers<TerminalWriteResult>()
    mocks.writeTerminal.mockReturnValueOnce(write.promise)
    const first = renderPane()
    await waitFor(() => expect(mocks.openTerminal).toHaveBeenCalledOnce())
    act(() => mocks.emitInput('ls\r'))
    await waitFor(() => expect(mocks.writeTerminal).toHaveBeenCalledOnce())
    first.unmount()
    // The Host no longer has the shell; the answer lands with no pane listening.
    const identity = mocks.writeTerminal.mock.calls[0]?.[3]
    await act(async () => {
      write.resolve({ status: 'rejected', acceptedBytes: 0, reason: 'terminal-not-open', identity })
      await write.promise
    })

    renderPane()

    await waitFor(() => expect(mocks.openTerminal).toHaveBeenCalledTimes(2))
    expect(mocks.openTerminal).toHaveBeenLastCalledWith(
      expect.not.objectContaining({ attachOnly: true }),
    )
  })
})
