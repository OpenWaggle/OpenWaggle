import { Terminal } from '@xterm/xterm'
import { afterEach, describe, expect, it } from 'vitest'
import { coldTerminalReplay } from '../terminal-replay'
import { BASH, OH_MY_ZSH, ZSH } from './terminal-replay-recorded-shells'

const COLS = 80
const ROWS = 24
const BANNER = '── Previous terminal session ──'

const terminals: Terminal[] = []
afterEach(() => {
  for (const terminal of terminals.splice(0)) terminal.dispose()
})

/** The rows a pane's xterm shows after it wrote `data`, without the blank rows below them. */
async function rows(data: string) {
  const terminal = new Terminal({ cols: COLS, rows: ROWS, scrollback: 1_000 })
  terminals.push(terminal)
  await new Promise<void>((resolve) => terminal.write(data, resolve))
  const buffer = terminal.buffer.active
  const drawn = Array.from(
    { length: buffer.length },
    // A space a shell drew to erase a character is a row's content too, so it is trimmed here.
    (_, index) => (buffer.getLine(index)?.translateToString(true) ?? '').trimEnd(),
  )
  while (drawn.at(-1) === '') drawn.pop()
  return drawn
}

// A restored terminal shows the commands as the person saw them while typing: a shell's line
// editor moves back over what it drew and draws it again (round 4 QA: "eecho", "cclear").
describe('a cold replay of what a shell drew while the person typed', () => {
  it('draws each zsh command line as typed', async () => {
    const live = await rows(ZSH)

    expect(await rows(coldTerminalReplay(ZSH))).toEqual([...live, BANNER])
    expect(live).toEqual([
      'user@mac qa-proj % echo before-exit-2',
      'before-exit-2',
      'user@mac qa-proj % echo fixed',
      'fixed',
      'user@mac qa-proj % echo aXbc',
      'aXbc',
      'user@mac qa-proj % echo ab',
      'ab',
      'user@mac qa-proj % exit',
    ])
  })

  it('draws each Oh My Zsh command line as typed, with the output a clear left', async () => {
    expect(await rows(coldTerminalReplay(OH_MY_ZSH))).toEqual([
      '➜  qa-proj clear; echo after-clear',
      'after-clear',
      '➜  qa-proj echo fixed',
      'fixed',
      '➜  qa-proj exit',
      BANNER,
    ])
  })

  it('draws each bash command line as typed, with what the person erased gone', async () => {
    const live = await rows(BASH)

    expect(await rows(coldTerminalReplay(BASH))).toEqual([...live, BANNER])
    expect(live).toEqual([
      'bash-3.2$ echo fixed',
      'fixed',
      'bash-3.2$ echo ab',
      'ab',
      'bash-3.2$ echo bc',
      'bc',
      'bash-3.2$ exit',
      'exit',
    ])
  })
})
