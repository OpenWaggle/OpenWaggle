import { SessionId } from '@shared/types/brand'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeDesktopWindow } from '../../__tests__/desktop-window.test-harness'
import { registerMainWindow } from '../../app-windows'
import { SHOWN_SESSION_FLUSH_MS } from '../agent-event-delivery'
import { broadcastAgentEvent, broadcastToWindows, setWindowShownSessions } from '../broadcast'

const SESSION = SessionId('session-1')

function token(delta: string, timestamp: number) {
  broadcastAgentEvent({
    sessionId: SESSION,
    event: {
      type: 'message_update',
      messageId: 'm1',
      role: 'assistant',
      assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta },
      timestamp,
    },
  })
}

describe('agent:event delivery to windows', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('merges a frame of tokens and sends them before any later message', () => {
    const main = fakeDesktopWindow()
    registerMainWindow(main.window)
    setWindowShownSessions(main.webContents, [SESSION])

    token('Hello', 1)
    token(' there', 2)
    broadcastToWindows('agent:run-completed', { sessionId: SESSION })

    expect(main.sent.map(([channel]) => channel)).toEqual(['agent:event', 'agent:run-completed'])
    expect(main.sent[0]?.[1]).toMatchObject({
      event: { assistantMessageEvent: { delta: 'Hello there' } },
    })
    vi.advanceTimersByTime(SHOWN_SESSION_FLUSH_MS)
    expect(main.sent).toHaveLength(2)
  })
})
