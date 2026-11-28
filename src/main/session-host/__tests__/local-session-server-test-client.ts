import net, { type Socket } from 'node:net'
import { decodeUnknownOrThrow, Schema } from '@shared/schema'
import type { SessionHostEventCursor } from '@shared/types/session-host-event'
import { LocalSessionFrameDecoder } from '../local-session-framing'

export class TestFrameReader {
  private readonly decoder = new LocalSessionFrameDecoder()
  private readonly values: unknown[] = []
  private readonly waiters: ((value: unknown) => void)[] = []

  constructor(socket: Socket) {
    socket.on('data', (chunk) => {
      for (const value of this.decoder.push(chunk)) {
        const waiter = this.waiters.shift()
        if (waiter) waiter(value)
        else this.values.push(value)
      }
    })
  }

  next() {
    const value = this.values.shift()
    if (value !== undefined) {
      const promise: Promise<unknown> = Promise.resolve(value)
      return promise
    }
    return new Promise<unknown>((resolve) => this.waiters.push(resolve))
  }
}

export function connectLocalSessionTestClient(endpoint: string) {
  return new Promise<Socket>((resolve, reject) => {
    const socket = net.createConnection(endpoint)
    socket.once('connect', () => resolve(socket))
    socket.once('error', reject)
  })
}

const testCursorSchema: Schema.Codec<SessionHostEventCursor> = Schema.Struct({
  hostInstanceId: Schema.String,
  sequence: Schema.Number,
})

/** The members of a Local Session server frame the tests read; values decode where they are used. */
const testServerFrameSchema = Schema.Struct({
  kind: Schema.String,
  requestId: Schema.optionalKey(Schema.Unknown),
  subscriptionId: Schema.optionalKey(Schema.Unknown),
  code: Schema.optionalKey(Schema.Unknown),
  message: Schema.optionalKey(Schema.Unknown),
  reason: Schema.optionalKey(Schema.Unknown),
  cursor: Schema.optionalKey(Schema.Unknown),
  payload: Schema.optionalKey(Schema.Unknown),
  event: Schema.optionalKey(Schema.Unknown),
})

export function decodeTestServerFrame(value: unknown) {
  return decodeUnknownOrThrow(testServerFrameSchema, value)
}

/** Whether a value is a server frame of that kind (and, when given, that error code). */
export function isTestServerFrame(value: unknown, kind: string, code?: string) {
  if (!Schema.is(testServerFrameSchema)(value)) return false
  return value.kind === kind && (code === undefined || value.code === code)
}

export function sessionHostCursorFromTestFrame(frame: unknown) {
  return decodeUnknownOrThrow(Schema.Struct({ cursor: testCursorSchema }), frame).cursor
}
