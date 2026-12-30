import type { SessionEntry } from '@earendil-works/pi-coding-agent'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'
import { createPiRunControl } from '../pi-run-control'
import { incorporatedUserMessageDisplay } from '../user-message-events'

describe('Pi steer sender projection', () => {
  it('projects sender metadata through createPiRunControl.steer into incorporated user events', async () => {
    const entries: SessionEntry[] = []
    let listener: ((event: unknown) => void) | undefined
    const session = {
      sessionManager: {
        appendCustomEntry: (customType: string, data: unknown) => {
          const parentId = entries.at(-1)?.id ?? null
          const id = `entry-${entries.length + 1}`
          entries.push({
            type: 'custom',
            id,
            parentId,
            timestamp: new Date().toISOString(),
            customType,
            data,
          })
          return id
        },
        getEntries: () => entries,
        getLeafId: () => entries.at(-1)?.id ?? null,
      },
      subscribe: (fn: (event: unknown) => void) => {
        listener = fn
        return () => {
          listener = undefined
        }
      },
      isCompacting: false,
      isStreaming: true,
      model: { input: ['text' as const] },
      steer: vi.fn(async (text: string) => {
        const userMessage = { role: 'user' as const, content: text, timestamp: Date.now() }
        listener?.({ type: 'message_start', message: userMessage })
        return text
      }),
    }

    const control = createPiRunControl(
      fromPartial<Parameters<typeof createPiRunControl>[0]>(session),
      new AbortController().signal,
    )
    const sender = { kind: 'queen' as const, sessionId: 'queen-1' }
    await control.steer({ text: 'Switch to the simpler approach', attachments: [] }, { sender })

    const display = incorporatedUserMessageDisplay(session.sessionManager, {
      role: 'user',
      content: 'Switch to the simpler approach',
      timestamp: Date.now(),
    })

    expect(display.sender).toEqual(sender)
  })
})
