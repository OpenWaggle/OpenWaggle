import { describe, expect, it } from 'vitest'
import { answerSentence } from '../detail-actions'

/* What the header's write answers say beside their control. */

const MOVED = {
  status: 'head-moved',
  headCommit: 'b'.repeat(40),
  message: 'The head changed.',
} as const

describe('answerSentence', () => {
  // Checked against `if (action === 'enable-auto-merge')` in detail-actions.ts.
  it('says new commits arrived for a merge and an auto-merge, at the head the Host saw', () => {
    expect(answerSentence({ action: 'merge', result: MOVED })).toBe(
      'New commits arrived (now at bbbbbbb), so this was not merged. Look at them in Commits or Code, then merge again.',
    )
    expect(
      answerSentence({ action: 'enable-auto-merge', result: { ...MOVED, headCommit: null } }),
    ).toBe(
      'New commits arrived, so auto-merge was not turned on. Look at them in Commits or Code, then try again.',
    )
  })

  // Checked against `lookAt` in detail-actions.ts: the inspector has no Commits or Code tab.
  it('names another place to look where the caller has no Commits or Code tab', () => {
    expect(answerSentence({ action: 'enable-auto-merge', result: MOVED }, 'on GitHub')).toBe(
      'New commits arrived (now at bbbbbbb), so auto-merge was not turned on. Look at them on GitHub, then try again.',
    )
  })

  it('keeps the Host’s sentence for another action, and says nothing for a done write', () => {
    expect(answerSentence({ action: 'update-branch', result: MOVED })).toBe('The head changed.')
    expect(answerSentence({ action: 'merge', result: { status: 'done', detail: null } })).toBeNull()
  })
})
