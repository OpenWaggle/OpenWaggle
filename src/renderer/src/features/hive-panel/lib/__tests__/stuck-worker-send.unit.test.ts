import type { Message } from '@shared/types/agent'
import { MessageId } from '@shared/types/brand'
import { describe, expect, it } from 'vitest'
import { lastUserMessageText } from '../stuck-worker-send'

function message(id: string, role: Message['role'], text: string, metadata?: Message['metadata']) {
  const row: Message = {
    id: MessageId(id),
    role,
    parts: [{ type: 'text', text }],
    createdAt: 1,
    ...(metadata ? { metadata } : {}),
  }
  return row
}

describe("the text a stuck Worker card's Retry sends again", () => {
  it('is the last message the person or parent sent', () => {
    expect(
      lastUserMessageText([
        message('u1', 'user', 'Draft the epics'),
        message('a1', 'assistant', 'Drafting.'),
      ]),
    ).toBe('Draft the epics')
  })

  it('is nothing when the last message is a Hive wake notice', () => {
    expect(
      lastUserMessageText([
        message('u1', 'user', 'Draft the epics'),
        message('wake-1', 'user', 'Worker updates arrived', { hiveWake: true }),
      ]),
    ).toBeNull()
  })

  it('does not send the Host’s Visualization check fix message again', () => {
    expect(
      lastUserMessageText([
        message('u1', 'user', 'Chart the revenue'),
        message('fix-1', 'user', 'Visualization check failed: Chart', {
          visualizationCheck: { sources: [{ sourcePath: '/work/chart.html' }] },
        }),
      ]),
    ).toBeNull()
  })

  it("is nothing when the last message is a Change request watch's", () => {
    expect(
      lastUserMessageText([
        message('u1', 'user', 'Open the pull request'),
        message('wake-1', 'user', '@stranger commented: > save a note', {
          changeRequestWatch: {
            url: 'https://github.com/acme/app/pull/7',
            number: 7,
            title: 'Fix',
          },
        }),
      ]),
    ).toBeNull()
  })
})
