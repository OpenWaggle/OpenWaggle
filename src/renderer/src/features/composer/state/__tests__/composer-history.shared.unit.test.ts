// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useComposerStore } from '../composer-store'

const PROMPT_HISTORY_KEY = 'openwaggle:prompt-history'

/** Another app window (the main window, or a Session pop-out) sends a prompt. */
function sentInOtherWindow(entries: readonly string[]) {
  localStorage.setItem(PROMPT_HISTORY_KEY, JSON.stringify(entries))
}

beforeEach(() => {
  localStorage.clear()
  useComposerStore.setState({ promptHistory: [], historyIndex: 0, draftInput: '' })
})

afterEach(() => localStorage.clear())

// Two windows write prompt history; neither drops the other's prompts.
describe('prompt history shared by two windows', () => {
  it('keeps the prompts the other window sent since this one read the history', () => {
    useComposerStore.getState().pushHistory('main 1')
    sentInOtherWindow(['main 1', 'pop-out 1'])

    useComposerStore.getState().pushHistory('main 2')

    expect(JSON.parse(localStorage.getItem(PROMPT_HISTORY_KEY) ?? '[]')).toEqual([
      'main 1',
      'pop-out 1',
      'main 2',
    ])
    expect(useComposerStore.getState().promptHistory).toEqual(['main 1', 'pop-out 1', 'main 2'])
    expect(useComposerStore.getState().historyUp('')).toBe('main 2')
    expect(useComposerStore.getState().historyUp('')).toBe('pop-out 1')
  })

  // Before this window sends anything.
  it('goes back through a prompt the other window sent since this one read the history', () => {
    useComposerStore.setState({ promptHistory: ['main 1'], historyIndex: 1 })
    sentInOtherWindow(['main 1', 'pop-out 1'])

    expect(useComposerStore.getState().historyUp('typing')).toBe('pop-out 1')
    expect(useComposerStore.getState().historyUp('')).toBe('main 1')
    expect(useComposerStore.getState().historyDown()).toBe('pop-out 1')
    expect(useComposerStore.getState().historyDown()).toBe('typing')
  })

  it('does not repeat a prompt the other window just sent', () => {
    sentInOtherWindow(['same'])
    useComposerStore.getState().pushHistory('same')
    expect(useComposerStore.getState().promptHistory).toEqual(['same'])
    expect(useComposerStore.getState().historyIndex).toBe(1)
  })
})
