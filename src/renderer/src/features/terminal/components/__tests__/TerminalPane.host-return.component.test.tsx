import type { TerminalWindowEventPayload } from '@shared/types/terminal'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { electronInvokeError } from '@/test-utils/electron-invoke-error'
import { attachResult } from './terminal-attach-result'
import {
  getTerminalPaneMocks,
  OWNER,
  renderPane,
  resetTerminalPaneHarness,
  TERMINAL_ID,
} from './terminal-pane-test-harness'

const mocks = getTerminalPaneMocks()
const RESTARTING = /restarting its Session Host/
const RESTARTING_SENTENCE =
  'OpenWaggle is restarting its Session Host. Open the terminal again once it is back.'

function sendEvent(event: TerminalWindowEventPayload['event']) {
  act(() => mocks.getEventHandler()?.({ ownerKey: OWNER, terminalId: TERMINAL_ID, event }))
}

const settleOpens = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20))
  })

/** The app reached a Host again; GUI main names a pane whose open a stopping Host refused. */
const HOST_BACK_AFTER_REFUSAL = { type: 'reattach-required', refusal: 'host_draining' } as const

async function renderRefusedPane() {
  mocks.openTerminal.mockRejectedValueOnce(
    electronInvokeError('terminal:open', RESTARTING_SENTENCE),
  )
  const rendered = renderPane()
  await waitFor(() => expect(screen.queryByText(RESTARTING)).not.toBeNull())
  return rendered
}

type AttachAnswer = ReturnType<typeof attachResult> & { readonly cwdMissing?: boolean }

/**
 * The Host the app reached: it has no shell for the refused terminal, so an attach-only open finds
 * none; an open that may start one gets `answer`.
 */
function newHost(answer: () => Promise<AttachAnswer>) {
  mocks.openTerminal.mockImplementation(async (input: { readonly attachOnly?: boolean }) =>
    input.attachOnly === true ? { ...attachResult(), running: false } : answer(),
  )
}

function drawn() {
  return (
    mocks.terminalInstances
      .at(-1)
      ?.write.mock.calls.map(([data]) => data)
      .join('') ?? ''
  )
}

// A terminal tab a stopping Session Host refused opens by itself once the app reaches a Host
// again, once: the person already asked for it. Any other failed open keeps its error and Retry.
describe('TerminalPane when the Session Host comes back after refusing it', () => {
  beforeEach(resetTerminalPaneHarness)

  it('opens the terminal once, starting its shell, when the Host is back', async () => {
    await renderRefusedPane()
    newHost(async () => ({ ...attachResult(), history: 'fresh$ ' }))

    sendEvent(HOST_BACK_AFTER_REFUSAL)

    await waitFor(() => expect(mocks.openTerminal).toHaveBeenCalledTimes(2))
    expect(mocks.openTerminal).toHaveBeenLastCalledWith(
      expect.not.objectContaining({ attachOnly: true }),
    )
    await waitFor(() => expect(screen.queryByText(RESTARTING)).toBeNull())
    expect(drawn()).toContain('fresh$ ')
    await settleOpens()
    expect(mocks.openTerminal).toHaveBeenCalledTimes(2)
  })

  it('shows the answer of that open: the working path is gone', async () => {
    await renderRefusedPane()
    newHost(async () => ({ ...attachResult(), running: false, cwdMissing: true }))

    sendEvent(HOST_BACK_AFTER_REFUSAL)

    expect(await screen.findByText('Working path no longer exists')).toBeInTheDocument()
    expect(screen.queryByText(RESTARTING)).toBeNull()
  })

  it('shows the new refusal when the Host it reached is stopping too', async () => {
    await renderRefusedPane()
    newHost(async () => {
      throw electronInvokeError('terminal:open', 'The Session Host is stopping again.')
    })

    sendEvent(HOST_BACK_AFTER_REFUSAL)

    expect(await screen.findByText('The Session Host is stopping again.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
  })

  it('opens the terminal when the panel is shown again after the Host came back hidden', async () => {
    const hidden = await renderRefusedPane()
    newHost(async () => attachResult())
    hidden.unmount()
    sendEvent(HOST_BACK_AFTER_REFUSAL)

    renderPane()

    await waitFor(() => expect(mocks.openTerminal).toHaveBeenCalledTimes(2))
    expect(mocks.openTerminal).toHaveBeenLastCalledWith(
      expect.not.objectContaining({ attachOnly: true }),
    )
    await settleOpens()
    expect(screen.queryByText(RESTARTING)).toBeNull()
    expect(mocks.openTerminal).toHaveBeenCalledTimes(2)
  })

  it('opens the terminal when the Host is back after a Retry the absent Host refused', async () => {
    await renderRefusedPane()
    mocks.restartTerminal.mockRejectedValueOnce(
      electronInvokeError('terminal:restart', 'This window is not attached to the Session Host.'),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(mocks.restartTerminal).toHaveBeenCalledOnce())
    await settleOpens()
    expect(screen.queryByText(RESTARTING)).not.toBeNull()
    newHost(async () => attachResult())

    sendEvent(HOST_BACK_AFTER_REFUSAL)

    await waitFor(() => expect(mocks.openTerminal).toHaveBeenCalledTimes(2))
    expect(mocks.openTerminal).toHaveBeenLastCalledWith(
      expect.not.objectContaining({ attachOnly: true }),
    )
    await waitFor(() => expect(screen.queryByText(RESTARTING)).toBeNull())
  })

  it('does nothing for a pane that was closed', async () => {
    const closed = await renderRefusedPane()
    closed.unmount()

    sendEvent(HOST_BACK_AFTER_REFUSAL)
    await settleOpens()

    expect(mocks.openTerminal).toHaveBeenCalledOnce()
  })

  it('only reattaches a pane that runs its shell again by the time the Host is back', async () => {
    await renderRefusedPane()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(screen.queryByText(RESTARTING)).toBeNull())

    sendEvent(HOST_BACK_AFTER_REFUSAL)

    await waitFor(() => expect(mocks.openTerminal).toHaveBeenCalledTimes(2))
    expect(mocks.openTerminal).toHaveBeenLastCalledWith(
      expect.objectContaining({ attachOnly: true }),
    )
  })

  it('keeps a failed open that was not a stopping Host refusal, with Retry', async () => {
    mocks.openTerminal.mockRejectedValueOnce(new Error('The terminal request is not valid: rows'))
    renderPane()
    await waitFor(() => expect(screen.queryByText(/not valid/)).not.toBeNull())
    mocks.openTerminal.mockResolvedValueOnce({ ...attachResult(), running: false })

    sendEvent({ type: 'reattach-required' })
    await waitFor(() => expect(mocks.openTerminal).toHaveBeenCalledTimes(2))
    await settleOpens()

    expect(mocks.openTerminal).toHaveBeenLastCalledWith(
      expect.objectContaining({ attachOnly: true }),
    )
    expect(screen.queryByText(/not valid/)).not.toBeNull()
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
  })
})
