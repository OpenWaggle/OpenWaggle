import { fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { useUIStore } from '@/shell/ui-store'
import { electronInvokeError, HOST_STOPPING_SENTENCE } from '@/test-utils/electron-invoke-error'
import {
  getTerminalPaneMocks,
  renderPane,
  resetTerminalPaneHarness,
} from './terminal-pane-test-harness'

const mocks = getTerminalPaneMocks()
const RESTARTING_SENTENCE =
  'OpenWaggle is restarting its Session Host. Open the terminal again once it is back.'

describe('TerminalPane when the Session Host refuses', () => {
  beforeEach(resetTerminalPaneHarness)

  it('shows only the Host sentence when opening and restarting are refused', async () => {
    mocks.openTerminal.mockRejectedValueOnce(
      electronInvokeError('terminal:open', RESTARTING_SENTENCE),
    )
    mocks.restartTerminal.mockRejectedValueOnce(electronInvokeError('terminal:restart'))
    renderPane()

    expect(await screen.findByText(RESTARTING_SENTENCE)).toBeInTheDocument()
    expect(screen.queryByText(/Error invoking remote method/u)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))

    await waitFor(() =>
      expect(useUIStore.getState().toastData).toMatchObject({
        message: HOST_STOPPING_SENTENCE,
        variant: 'error',
      }),
    )
  })
})
