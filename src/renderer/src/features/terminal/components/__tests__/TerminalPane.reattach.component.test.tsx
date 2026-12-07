import { act, waitFor } from '@testing-library/react'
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
})
