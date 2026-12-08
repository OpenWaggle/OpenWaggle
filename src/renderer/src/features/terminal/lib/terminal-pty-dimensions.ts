import { TERMINAL } from '@shared/constants/resource-limits'

function within(value: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, value))
}

/**
 * The PTY size the Session Host accepts for a viewport. xterm's fit addon proposes as little as
 * one row for a squeezed panel, which the Host's terminal limits refuse.
 */
export function terminalPtyDimensions(viewport: { readonly cols: number; readonly rows: number }) {
  return {
    cols: within(viewport.cols, TERMINAL.MIN_COLS, TERMINAL.MAX_COLS),
    rows: within(viewport.rows, TERMINAL.MIN_ROWS, TERMINAL.MAX_ROWS),
  }
}
