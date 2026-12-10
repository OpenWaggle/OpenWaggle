import type { TerminalWindowEventPayload } from '@shared/types/terminal'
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
const BANNER = '── Previous terminal session ──'
/** What the Host draws when it starts a new shell for a terminal whose shell ended. */
const NEW_SHELL_BEHIND_HISTORY = `$ echo before-exit\r\nbefore-exit\r\n${BANNER}\r\n$ `

function sendEvent(event: TerminalWindowEventPayload['event']) {
  act(() => mocks.getEventHandler()?.({ ownerKey: OWNER, terminalId: TERMINAL_ID, event }))
}

const recordedExit = () => useTerminalStore.getState().exits[runtimeKeyOf(OWNER, TERMINAL_ID)]

function drawn() {
  return (
    mocks.terminalInstances
      .at(-1)
      ?.write.mock.calls.map(([data]) => data)
      .join('') ?? ''
  )
}

/** The person selects the tab again: its pane mounts and opens the terminal, starting a shell. */
async function showTabAgain() {
  mocks.openTerminal.mockResolvedValueOnce({ ...attachResult(), history: NEW_SHELL_BEHIND_HISTORY })
  renderPane()
  await waitFor(() => expect(drawn()).toContain(BANNER))
}

// A pane shows one status. Once an open answers with a running shell, the footer no longer says
// the shell exited, whichever way the pane learned of the exit (round 4 QA, B2-3 and B3-close).
describe('TerminalPane shown again after its shell ended', () => {
  beforeEach(resetTerminalPaneHarness)

  it('drops "Shell exited" when the tab shown again starts a new shell after `exit`', async () => {
    mocks.openTerminal.mockResolvedValueOnce(attachResult())
    const first = renderPane()
    await waitFor(() => expect(mocks.openTerminal).toHaveBeenCalledOnce())
    // The person typed `exit`.
    sendEvent({ type: 'exited', exitCode: 0 })
    expect(await screen.findByText('Shell exited')).toBeInTheDocument()
    // Another tab is selected, and the Host stops and comes back meanwhile.
    first.unmount()

    await showTabAgain()

    await waitFor(() => expect(screen.queryByText(/Shell exited/)).toBeNull())
    expect(screen.queryByRole('button', { name: /Restart/ })).toBeNull()
    expect(recordedExit()).toBeUndefined()
  })

  it('drops "Shell exited" when the tab shown again starts a new shell after a Host stop ended it', async () => {
    mocks.openTerminal.mockResolvedValueOnce(attachResult())
    const first = renderPane()
    await waitFor(() => expect(mocks.openTerminal).toHaveBeenCalledOnce())
    // `openwaggle host stop` ended the shell; the reattach to the new Host finds none.
    mocks.openTerminal.mockResolvedValueOnce({
      ...attachResult(),
      history: `$ echo before-exit\r\nbefore-exit\r\n${BANNER}\r\n`,
      running: false,
    })
    sendEvent({ type: 'reattach-required' })
    expect(await screen.findByText('Shell exited')).toBeInTheDocument()
    first.unmount()

    await showTabAgain()

    await waitFor(() => expect(screen.queryByText(/Shell exited/)).toBeNull())
    expect(recordedExit()).toBeUndefined()
  })

  it('keeps "Shell exited" when the tab shown again finds no shell running', async () => {
    mocks.openTerminal.mockResolvedValueOnce(attachResult())
    const first = renderPane()
    await waitFor(() => expect(mocks.openTerminal).toHaveBeenCalledOnce())
    sendEvent({ type: 'exited', exitCode: 3 })
    expect(await screen.findByText('Shell exited (code 3)')).toBeInTheDocument()
    first.unmount()
    mocks.openTerminal.mockResolvedValueOnce({ ...attachResult(), running: false, exitCode: 3 })

    renderPane()

    await waitFor(() => expect(mocks.openTerminal).toHaveBeenCalledTimes(2))
    expect(await screen.findByText('Shell exited (code 3)')).toBeInTheDocument()
    expect(recordedExit()).toBe(3)
  })

  it('shows the exit of the new shell when it ends too', async () => {
    mocks.openTerminal.mockResolvedValueOnce(attachResult())
    const first = renderPane()
    await waitFor(() => expect(mocks.openTerminal).toHaveBeenCalledOnce())
    sendEvent({ type: 'exited', exitCode: 0 })
    first.unmount()
    await showTabAgain()
    await waitFor(() => expect(screen.queryByText(/Shell exited/)).toBeNull())

    sendEvent({ type: 'exited', exitCode: 2 })

    expect(await screen.findByText('Shell exited (code 2)')).toBeInTheDocument()
  })
})
