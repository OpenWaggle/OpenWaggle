import type { MachineStreamData } from '@shared/types/local-session-protocol'
import type { TerminalActivitySnapshot, TerminalEventPayload } from '@shared/types/terminal'
import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'
import type {
  HostMachineConnection,
  HostMachineStreamOptions,
  MachineStreamOwnerAck,
} from '../../application/host-machine-connection'
import { terminalSurfaceIdOf } from '../../ports/terminal-event-sink'
import { makeConnectionTerminalEventSink } from '../connection-terminal-event-sink'

interface FakeStream {
  readonly options: HostMachineStreamOptions
  readonly sent: MachineStreamData[]
  closed: boolean
  /** Holds the next send until released, as a connection out of credit does. */
  hold: PromiseWithResolvers<boolean> | null
}

function fakeConnection(connectionId: string) {
  const streams: FakeStream[] = []
  const closeListeners: (() => void)[] = []
  const connection: HostMachineConnection = {
    connectionId,
    openStream: (options = {}) => {
      const stream: FakeStream = { options, sent: [], closed: false, hold: null }
      streams.push(stream)
      return {
        streamId: `${connectionId}-stream-${String(streams.length)}`,
        send: (data) => {
          if (stream.closed) return Promise.resolve(false)
          stream.sent.push(data)
          return stream.hold?.promise ?? Promise.resolve(true)
        },
        close: () => {
          stream.closed = true
          options.onClose?.()
        },
      }
    },
    onClose: (listener) => {
      closeListeners.push(listener)
      return () => undefined
    },
  }
  const close = () => {
    for (const stream of streams) {
      stream.closed = true
      stream.options.onClose?.()
    }
    for (const listener of closeListeners) listener()
  }
  return { connection, streams, close }
}

const output: TerminalEventPayload = {
  ownerKey: 'session-1',
  terminalId: 'main',
  event: { type: 'output', data: 'hi', outputGeneration: 1, startOffset: 0, endOffset: 2 },
}
const KEY = 'session-1::main'

function sinkWith(acknowledgeOutput = vi.fn<(ack: MachineStreamOwnerAck) => void>()) {
  return { sink: makeConnectionTerminalEventSink({ acknowledgeOutput }), acknowledgeOutput }
}

describe('the connection terminal event sink', () => {
  it('delivers nothing, and so acknowledges at once, when no page watches the terminal', async () => {
    const { sink } = sinkWith()
    await expect(Effect.runPromise(sink.emit(output))).resolves.toBe(0)
  })

  it('sends one frame per connection naming its pages, and counts each page', async () => {
    const { sink } = sinkWith()
    const first = fakeConnection('connection-1')
    const second = fakeConnection('connection-2')
    await Effect.runPromise(sink.bindConnection(first.connection))
    await Effect.runPromise(sink.bindConnection(second.connection))
    await Effect.runPromise(sink.attach(KEY, terminalSurfaceIdOf('connection-1', '3.0')))
    await Effect.runPromise(sink.attach(KEY, terminalSurfaceIdOf('connection-1', '4.0')))
    await Effect.runPromise(sink.attach(KEY, terminalSurfaceIdOf('connection-2', '3.0')))

    await expect(Effect.runPromise(sink.emit(output))).resolves.toBe(3)

    expect(first.streams[0]?.sent).toEqual([
      { kind: 'terminal-event', event: { ...output, surfaces: ['3.0', '4.0'] } },
    ])
    expect(second.streams[0]?.sent).toEqual([
      { kind: 'terminal-event', event: { ...output, surfaces: ['3.0'] } },
    ])
  })

  it('waits for stream credit before the next chunk can follow', async () => {
    const { sink } = sinkWith()
    const app = fakeConnection('connection-1')
    await Effect.runPromise(sink.bindConnection(app.connection))
    await Effect.runPromise(sink.attach(KEY, terminalSurfaceIdOf('connection-1', '3.0')))
    await Effect.runPromise(sink.emit({ ...output, event: { type: 'closed' } }))
    const stream = app.streams[0]
    if (!stream) throw new Error('no stream opened')
    stream.hold = Promise.withResolvers<boolean>()

    let delivered: number | null = null
    const pending = Effect.runPromise(sink.emit(output)).then((count) => {
      delivered = count
    })
    await Promise.resolve()
    expect(delivered).toBeNull()
    stream.hold.resolve(true)
    await pending
    expect(delivered).toBe(1)
  })

  it('counts a frame its stream refused as delivered to nobody', async () => {
    const { sink } = sinkWith()
    const app = fakeConnection('connection-1')
    await Effect.runPromise(sink.bindConnection(app.connection))
    await Effect.runPromise(sink.attach(KEY, terminalSurfaceIdOf('connection-1', '3.0')))
    await Effect.runPromise(sink.emit({ ...output, event: { type: 'closed' } }))
    const stream = app.streams[0]
    if (!stream) throw new Error('no stream opened')
    stream.hold = Promise.withResolvers<boolean>()
    stream.hold.resolve(false)

    await expect(Effect.runPromise(sink.emit(output))).resolves.toBe(0)
  })

  it('hands the renderer acknowledgement on its stream to the service', async () => {
    const { sink, acknowledgeOutput } = sinkWith()
    const app = fakeConnection('connection-1')
    await Effect.runPromise(sink.bindConnection(app.connection))
    await Effect.runPromise(sink.attach(KEY, terminalSurfaceIdOf('connection-1', '3.0')))
    await Effect.runPromise(sink.emit(output))
    const ack: MachineStreamOwnerAck = {
      kind: 'terminal-output',
      ownerKey: 'session-1',
      terminalId: 'main',
      outputGeneration: 1,
      endOffset: 2,
    }

    app.streams[0]?.options.onAcknowledge?.(ack)

    expect(acknowledgeOutput).toHaveBeenCalledExactlyOnceWith(ack)
  })

  it('closes the stream once no page of the connection watches the terminal', async () => {
    const { sink } = sinkWith()
    const app = fakeConnection('connection-1')
    await Effect.runPromise(sink.bindConnection(app.connection))
    const page = terminalSurfaceIdOf('connection-1', '3.0')
    await Effect.runPromise(sink.attach(KEY, page))
    await Effect.runPromise(sink.emit(output))

    await expect(Effect.runPromise(sink.detachSurface(page))).resolves.toEqual([KEY])
    expect(app.streams[0]?.closed).toBe(true)
  })

  it('sends only the newest activity snapshot to each bound connection', async () => {
    const { sink } = sinkWith()
    const app = fakeConnection('connection-1')
    const snapshot = (revision: number) => {
      const value: TerminalActivitySnapshot = { revision, summaries: [], truncated: false }
      return value
    }
    sink.publishActivity(snapshot(1))
    await Effect.runPromise(sink.bindConnection(app.connection))
    const stream = app.streams[0]
    if (!stream) throw new Error('no activity stream opened')
    stream.hold = Promise.withResolvers<boolean>()
    sink.publishActivity(snapshot(2))
    sink.publishActivity(snapshot(3))
    sink.publishActivity(snapshot(4))
    stream.hold.resolve(true)
    await vi.waitFor(() => expect(stream.sent).toHaveLength(3))

    expect(
      stream.sent.map((data) => data.kind === 'terminal-activity' && data.event.revision),
    ).toEqual([1, 2, 4])
  })
})
