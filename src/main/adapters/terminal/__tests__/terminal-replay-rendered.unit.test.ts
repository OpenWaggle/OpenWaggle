import { Terminal } from '@xterm/xterm'
import { afterEach, describe, expect, it } from 'vitest'
import { endedSnapshot } from '../terminal-open-snapshots'
import { COLD_REPLAY_STATE_BOUNDARY, coldTerminalReplay } from '../terminal-replay'

const COLS = 40
const ROWS = 6
const BANNER = '── Previous terminal session ──'
const LONG_HISTORY_LINES = 50

const terminals: Terminal[] = []
afterEach(() => {
  for (const terminal of terminals.splice(0)) terminal.dispose()
})

/** What a pane's xterm shows after it wrote `data`: every buffer row and the cursor row. */
async function render(data: string) {
  const terminal = new Terminal({ cols: COLS, rows: ROWS, scrollback: 1_000 })
  terminals.push(terminal)
  await new Promise<void>((resolve) => terminal.write(data, resolve))
  const buffer = terminal.buffer.active
  const rows = Array.from(
    { length: buffer.length },
    (_, index) => buffer.getLine(index)?.translateToString(true) ?? '',
  )
  return { rows, cursorRow: buffer.baseY + buffer.cursorY, cursorX: buffer.cursorX }
}

// The replay is written into a fresh xterm, then the new shell prints its prompt at the cursor.
describe('a cold replay as the pane draws it', () => {
  it('draws the banner below a one-line history, and the new prompt below the banner', async () => {
    const drawn = await render(`${coldTerminalReplay('user@mac qa-proj % ')}new % `)

    expect(drawn.rows.slice(0, 3)).toEqual(['user@mac qa-proj % ', BANNER, 'new % '])
  })

  it('keeps every line of a history taller than the pane, with the banner after the last', async () => {
    const lines = Array.from({ length: LONG_HISTORY_LINES }, (_, index) => `line ${index}`)
    const drawn = await render(`${coldTerminalReplay(lines.join('\r\n'))}new % `)

    expect(drawn.rows.slice(0, LONG_HISTORY_LINES + 2)).toEqual([...lines, BANNER, 'new % '])
    expect(drawn.rows[drawn.cursorRow]).toBe('new % ')
  })

  it('draws an ended pane its scrollback with the banner below it', async () => {
    const snapshot = endedSnapshot(undefined, 'run2-restarted\r\nuser@mac qa-proj % ')
    const drawn = await render(snapshot.history)

    expect(drawn.rows.slice(0, 3)).toEqual(['run2-restarted', 'user@mac qa-proj % ', BANNER])
    expect({ row: drawn.cursorRow, column: drawn.cursorX }).toEqual({ row: 3, column: 0 })
  })

  it('draws a second replay below the first, as a restarted shell that ended shows it', async () => {
    const restarted = `${coldTerminalReplay('first % echo run2')}run2\r\nsecond % `
    const drawn = await render(coldTerminalReplay(restarted))

    expect(drawn.rows.slice(0, 5)).toEqual([
      'first % echo run2',
      BANNER,
      'run2',
      'second % ',
      BANNER,
    ])
  })

  it('still resets a scroll region and origin mode a program left behind', async () => {
    // A region of rows 2 to 4 with origin mode on: row 1 would mean the region's first row.
    const drawn = await render(
      `\x1b[2;4r\x1b[?6h${COLD_REPLAY_STATE_BOUNDARY}\x1b[1;1HX\x1b[6;1Ha\r\nb`,
    )

    expect(drawn.rows[0]).toBe('X')
    // Past the bottom row the whole screen scrolls, not only the old region.
    expect(drawn.rows.slice(-2)).toEqual(['a', 'b'])
    expect(drawn.rows).toHaveLength(ROWS + 1)
  })
})
