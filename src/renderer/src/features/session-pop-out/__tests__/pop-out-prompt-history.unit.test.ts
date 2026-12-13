// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const PROMPT_HISTORY_KEY = 'openwaggle:prompt-history'

/** A window's own composer store: each window loads its modules once, over one `localStorage`. */
async function windowComposer() {
  vi.resetModules()
  const { useComposerStore } = await import('@/features/composer/state/composer-store')
  return useComposerStore.getState
}

/** What Up gives, press after press, until there is nothing older. */
function upPresses(composer: Awaited<ReturnType<typeof windowComposer>>) {
  const recalled: string[] = []
  for (let entry = composer().historyUp(''); entry !== null; entry = composer().historyUp('')) {
    recalled.push(entry)
  }
  return recalled
}

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem(PROMPT_HISTORY_KEY, JSON.stringify(['before']))
})

afterEach(() => localStorage.clear())

/*
 * After two prompts sent in a pop-out and a return, Up in the main window gave "history two",
 * "history two", "history one". The stored history has no duplicate: the second "history two" is
 * the composer's text while that Up moves the caret to the start of the line (`KeyboardPlugin`
 * recalls only from the start, and a recall leaves the caret at the end).
 */
describe('prompt history after a pop-out', () => {
  it('gives each prompt the pop-out sent once, newest first, in the main window', async () => {
    const mainWindow = await windowComposer()
    const popOut = await windowComposer()

    popOut().pushHistory('history one')
    popOut().pushHistory('history two')

    expect(JSON.parse(localStorage.getItem(PROMPT_HISTORY_KEY) ?? '[]')).toEqual([
      'before',
      'history one',
      'history two',
    ])
    expect(upPresses(mainWindow)).toEqual(['history two', 'history one', 'before'])
  })

  it('adds the main window prompt after them, once', async () => {
    const mainWindow = await windowComposer()
    const popOut = await windowComposer()
    popOut().pushHistory('history one')
    popOut().pushHistory('history two')

    mainWindow().pushHistory('history two')
    mainWindow().pushHistory('history three')

    expect(upPresses(mainWindow)).toEqual(['history three', 'history two', 'history one', 'before'])
  })
})
