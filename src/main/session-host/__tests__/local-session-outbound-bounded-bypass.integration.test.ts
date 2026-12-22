import fs from 'node:fs/promises'
import type { Socket } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { LOCAL_SESSION_CURRENT_REVISION } from '@shared/types/local-session-protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SessionHostEventHub } from '../../application/session-host-event-hub'
import { SessionHostLiveness } from '../../application/session-host-liveness'
import { encodeLocalSessionFrame, MAX_LOCAL_SESSION_FRAME_BYTES } from '../local-session-framing'
import { type LocalSessionServerHandle, listenLocalSessionServer } from '../local-session-server'
import { connectLocalSessionTestClient, TestFrameReader } from './local-session-server-test-client'

const LARGE_RESPONSE_BYTES = 10 * 1024 * 1024
const RETAINED_LARGE_RESPONSE_BYTES = LARGE_RESPONSE_BYTES + MAX_LOCAL_SESSION_FRAME_BYTES
const OUTBOUND_BUDGET_BYTES = 96 * 1024 * 1024

function requestedResponseBytes(value: unknown) {
  if (
    typeof value === 'object' &&
    value !== null &&
    'responseBytes' in value &&
    typeof value.responseBytes === 'number'
  ) {
    return value.responseBytes
  }
  return 0
}

describe('Local Session bounded command and subscription sends (#691)', () => {
  let temporaryRoot = ''
  let handle: LocalSessionServerHandle | null = null
  const clients: Socket[] = []

  beforeEach(async () => {
    temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-outbound-bounded-bypass-'))
  })

  afterEach(async () => {
    for (const client of clients.splice(0)) client.destroy()
    if (handle) await handle.close()
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  async function connect(endpoint: string, version: string) {
    const socket = await connectLocalSessionTestClient(endpoint)
    clients.push(socket)
    const reader = new TestFrameReader(socket)
    socket.write(
      encodeLocalSessionFrame({
        protocol: 'openwaggle-local-session',
        supportedRevisions: [LOCAL_SESSION_CURRENT_REVISION],
        clientKind: 'cli',
        clientVersion: version,
      }),
    )
    await expect(reader.next()).resolves.toMatchObject({
      accepted: true,
      revision: LOCAL_SESSION_CURRENT_REVISION,
    })
    return { socket, reader }
  }

  it('delivers small command replies and subscription events while large answers fill the reserved budget', async () => {
    const endpoint = path.join(temporaryRoot, 'bounded-bypass.sock')
    const eventHub = new SessionHostEventHub({ hostInstanceId: 'host-current' })
    handle = await listenLocalSessionServer(endpoint, {
      hostInstanceId: 'host-current',
      eventHub,
      liveness: new SessionHostLiveness({
        idleGracePeriodMs: 60_000,
        requestShutdown: vi.fn(),
      }),
      maxPendingOutboundBytesGlobal: OUTBOUND_BUDGET_BYTES,
      outboundCapacityWaitMs: 30_000,
      authenticate: async () => ({ callerId: 'local-user' }),
      dispatch: async ({ payload }) => ({ text: 'x'.repeat(requestedResponseBytes(payload)) }),
    })

    const stalledA = await connect(endpoint, 'stalled-a')
    const stalledB = await connect(endpoint, 'stalled-b')
    const largeWaiter = await connect(endpoint, 'large-waiter')
    const smallClient = await connect(endpoint, 'small-command')
    const subscriber = await connect(endpoint, 'event-subscriber')

    subscriber.socket.write(encodeLocalSessionFrame({ kind: 'subscribe', requestId: 'sub-1' }))
    await expect(subscriber.reader.next()).resolves.toMatchObject({
      kind: 'subscribed',
      requestId: 'sub-1',
    })

    stalledA.socket.pause()
    stalledB.socket.pause()
    stalledA.socket.write(
      encodeLocalSessionFrame({
        kind: 'command',
        requestId: 'large-a',
        payload: { responseBytes: LARGE_RESPONSE_BYTES },
      }),
    )
    await vi.waitFor(() => {
      expect(handle?.outboundByteUsage().pendingBytes).toBeGreaterThan(
        RETAINED_LARGE_RESPONSE_BYTES,
      )
    })
    stalledB.socket.write(
      encodeLocalSessionFrame({
        kind: 'command',
        requestId: 'large-b',
        payload: { responseBytes: LARGE_RESPONSE_BYTES },
      }),
    )
    await vi.waitFor(() => {
      expect(handle?.outboundByteUsage().pendingBytes).toBeGreaterThan(
        RETAINED_LARGE_RESPONSE_BYTES * 2,
      )
    })

    // Queue a 3rd large response that must wait behind the 72 MiB reservation.
    largeWaiter.socket.write(
      encodeLocalSessionFrame({
        kind: 'command',
        requestId: 'large-wait',
        payload: { responseBytes: LARGE_RESPONSE_BYTES },
      }),
    )
    await new Promise((resolve) => setTimeout(resolve, 50))

    // Both a small command reply and a live subscription event bypass the 72 MiB reservation.
    const startedAt = performance.now()
    smallClient.socket.write(
      encodeLocalSessionFrame({
        kind: 'command',
        requestId: 'small-1',
        payload: { responseBytes: 64 },
      }),
    )
    eventHub.publish({
      kind: 'session-list-changed',
      sessionId: 'session-1',
      change: 'updated',
      catalogOnly: true,
    })

    await expect(smallClient.reader.next()).resolves.toMatchObject({
      kind: 'response',
      requestId: 'small-1',
      payload: { text: 'x'.repeat(64) },
    })
    await expect(subscriber.reader.next()).resolves.toMatchObject({
      kind: 'event',
      event: {
        payload: { kind: 'session-list-changed', sessionId: 'session-1', change: 'updated' },
      },
    })
    expect(performance.now() - startedAt).toBeLessThan(1_000)

    stalledA.socket.destroy()
    stalledB.socket.destroy()
    await expect(largeWaiter.reader.next()).resolves.toMatchObject({
      kind: 'response',
      requestId: 'large-wait',
    })
  })

  it('routes large sessions:get-detail replies straight to encoderTurn so pendingBytes covers held payloads with no double encode', async () => {
    const endpoint = path.join(temporaryRoot, 'unbounded-large-read.sock')
    let detailEncodes = 0
    handle = await listenLocalSessionServer(endpoint, {
      hostInstanceId: 'host-current',
      eventHub: new SessionHostEventHub({ hostInstanceId: 'host-current' }),
      liveness: new SessionHostLiveness({
        idleGracePeriodMs: 60_000,
        requestShutdown: vi.fn(),
      }),
      maxPendingOutboundBytesGlobal: OUTBOUND_BUDGET_BYTES,
      outboundCapacityWaitMs: 30_000,
      authenticate: async () => ({ callerId: 'local-user' }),
      dispatch: async ({ payload }) => ({
        toJSON: () => {
          detailEncodes += 1
          return { text: 'x'.repeat(requestedResponseBytes(payload)) }
        },
      }),
    })

    const stalledA = await connect(endpoint, 'detail-a')
    const stalledB = await connect(endpoint, 'detail-b')
    const waiter = await connect(endpoint, 'detail-waiter')
    stalledA.socket.pause()
    stalledB.socket.pause()

    const sendDetailRead = (socket: Socket, requestId: string) => {
      socket.write(
        encodeLocalSessionFrame({
          kind: 'command',
          requestId,
          payload: {
            contract: 'host-ui-v1',
            request: { channel: 'sessions:get-detail' },
            responseBytes: LARGE_RESPONSE_BYTES,
          },
        }),
      )
    }

    sendDetailRead(stalledA.socket, 'detail-1')
    await vi.waitFor(() => {
      expect(handle?.outboundByteUsage().pendingBytes).toBeGreaterThan(
        RETAINED_LARGE_RESPONSE_BYTES,
      )
    })
    sendDetailRead(stalledB.socket, 'detail-2')
    await vi.waitFor(() => {
      expect(handle?.outboundByteUsage().pendingBytes).toBeGreaterThan(
        RETAINED_LARGE_RESPONSE_BYTES * 2,
      )
    })
    expect(detailEncodes).toBe(2)

    // With the budget full, a third sessions:get-detail reply waits BEFORE encoding at all.
    sendDetailRead(waiter.socket, 'detail-3')
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(detailEncodes).toBe(2)
    expect(handle?.outboundByteUsage().pendingBytes).toBeGreaterThan(
      RETAINED_LARGE_RESPONSE_BYTES * 2,
    )
    expect(handle?.outboundByteUsage().pendingBytes).toBeLessThan(
      RETAINED_LARGE_RESPONSE_BYTES * 2 + 2048,
    )

    // Once room opens, the stalled detail encodes once and its held payload is accounted for.
    waiter.socket.pause()
    stalledA.socket.destroy()
    stalledB.socket.destroy()
    await vi.waitFor(() => {
      expect(detailEncodes).toBe(3)
      expect(handle?.outboundByteUsage().pendingBytes).toBeGreaterThan(
        RETAINED_LARGE_RESPONSE_BYTES,
      )
    })
    waiter.socket.resume()
    await expect(waiter.reader.next()).resolves.toMatchObject({
      kind: 'response',
      requestId: 'detail-3',
    })
    await vi.waitFor(() => expect(handle?.outboundByteUsage().pendingBytes).toBe(0))
  })
})
