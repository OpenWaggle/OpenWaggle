import { TERMINAL } from '@shared/constants/resource-limits'
import { waitFor } from '@testing-library/react'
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

/** What xterm's fit addon proposes for a panel squeezed to one row: it allows 1 row, 2 columns. */
function fitToOneRow() {
  mocks.fitTerminal.mockImplementation(() => {
    for (const terminal of mocks.terminalInstances) Object.assign(terminal, { cols: 2, rows: 1 })
  })
}

describe('TerminalPane geometry the Session Host accepts', () => {
  beforeEach(resetTerminalPaneHarness)

  it('opens and resizes within the terminal limits when the panel is squeezed to one row', async () => {
    fitToOneRow()
    mocks.openTerminal.mockResolvedValue(attachResult())
    renderPane()

    await waitFor(() => expect(mocks.openTerminal).toHaveBeenCalledOnce())
    expect(mocks.openTerminal).toHaveBeenCalledWith(
      expect.objectContaining({ cols: TERMINAL.MIN_COLS, rows: TERMINAL.MIN_ROWS }),
    )
    await waitFor(() =>
      expect(mocks.resizeTerminal).toHaveBeenCalledWith(
        OWNER,
        TERMINAL_ID,
        TERMINAL.MIN_COLS,
        TERMINAL.MIN_ROWS,
      ),
    )
  })
})
