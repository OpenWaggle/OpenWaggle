import type { DesktopRelayRequest } from '@shared/schemas/desktop-relay'
import { describe, expect, it, vi } from 'vitest'
import { makeDesktopRelayHub } from '../desktop-relay'
import type { HostMachineConnection, HostMachineStreamOptions } from '../host-machine-connection'

function connection(connectionId: string, queued = true) {
  const sent: DesktopRelayRequest[] = []
  let options: HostMachineStreamOptions = {}
  const value: HostMachineConnection = {
    connectionId,
    openStream: (streamOptions = {}) => {
      options = streamOptions
      return {
        streamId: `${connectionId}-relay`,
        send: (data) => {
          if (data.kind === 'desktop-relay-request') sent.push(data.event)
          return Promise.resolve(queued)
        },
        close: () => options.onClose?.(),
      }
    },
    onClose: () => () => undefined,
  }
  return { value, sent, close: () => options.onClose?.() }
}

const OPEN = { kind: 'open-url', url: 'https://example.com' } as const

describe('the Host side of the desktop relay', () => {
  it('sends to the app attached last, stamped with the Host instance, and takes its answer', async () => {
    const hub = makeDesktopRelayHub({ requestId: () => 'request-1' })
    const first = connection('first')
    const last = connection('last')
    hub.attach(first.value, 'host-1')
    expect(hub.attach(last.value, 'host-1')).toEqual({
      streamId: 'last-relay',
      hostInstanceId: 'host-1',
    })
    // Attaching again answers the same stream.
    expect(hub.attach(last.value, 'host-1')).toEqual({
      streamId: 'last-relay',
      hostInstanceId: 'host-1',
    })

    const result = hub.request(OPEN)
    await vi.waitFor(() => expect(last.sent).toHaveLength(1))
    expect(first.sent).toEqual([])
    expect(last.sent[0]).toEqual({ requestId: 'request-1', hostInstanceId: 'host-1', action: OPEN })

    // Only the connection the request went to answers it.
    expect(hub.answer('first', { requestId: 'request-1', outcome: { kind: 'done' } })).toBe(false)
    expect(hub.answer('last', { requestId: 'request-1', outcome: { kind: 'done' } })).toBe(true)
    await expect(result).resolves.toEqual({ kind: 'done' })
  })

  it('answers no-app with nothing attached and once the app went away', async () => {
    const hub = makeDesktopRelayHub()
    await expect(hub.request(OPEN)).resolves.toEqual({ kind: 'no-app' })

    const app = connection('app')
    hub.attach(app.value, 'host-1')
    expect(hub.isAttached()).toBe(true)
    app.close()

    expect(hub.isAttached()).toBe(false)
    await expect(hub.request(OPEN)).resolves.toEqual({ kind: 'no-app' })
  })

  it('answers no-answer when the app is too slow or its stream closed before sending', async () => {
    vi.useFakeTimers()
    try {
      const hub = makeDesktopRelayHub({ answerTimeoutMs: 1000 })
      hub.attach(connection('slow').value, 'host-1')
      const slow = hub.request(OPEN)
      await vi.advanceTimersByTimeAsync(1000)
      await expect(slow).resolves.toEqual({ kind: 'no-answer' })

      const closing = makeDesktopRelayHub()
      closing.attach(connection('closed', false).value, 'host-1')
      await expect(closing.request(OPEN)).resolves.toEqual({ kind: 'no-answer' })
    } finally {
      vi.useRealTimers()
    }
  })
})
