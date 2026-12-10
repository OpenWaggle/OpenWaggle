import fs from 'node:fs/promises'
import type { Socket } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { LOCAL_SESSION_CURRENT_REVISION } from '@shared/types/local-session-protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SessionHostEventHub } from '../../application/session-host-event-hub'
import { SessionHostLiveness } from '../../application/session-host-liveness'
import { encodeLocalSessionFrame } from '../local-session-framing'
import {
  MAX_MACHINE_BYTES_PER_CONNECTION,
  MAX_MACHINE_FRAMES_PER_CONNECTION,
} from '../local-session-machine-lanes'
import { type LocalSessionServerHandle, listenLocalSessionServer } from '../local-session-server'
import { connectLocalSessionTestClient, TestFrameReader } from './local-session-server-test-client'

/** How long a write may wait for the Host to read before the flood counts as held back. */
const STALL_MS = 1_500
/** Without bounds the Host read all of this; with them it stops reading long before. */
const FLOOD_BYTES = 256 * 1024 * 1024
const HELD_BACK_BELOW_BYTES = 64 * 1024 * 1024

function machineFrame(index: number, text: string) {
  return encodeLocalSessionFrame({
    kind: 'machine',
    requestId: `request-${String(index)}`,
    channel: 'test:write',
    laneKey: `lane-${String(index % 300)}`,
    args: [{ kind: 'value', value: text }],
  })
}

/** Writes machine frames without reading anything, until the Host stops reading or closes. */
async function flood(socket: Socket, frameTextBytes: number) {
  const text = 'x'.repeat(frameTextBytes)
  let written = 0
  let closed = false
  socket.once('close', () => {
    closed = true
  })
  for (let index = 0; written < FLOOD_BYTES && !closed; index += 1) {
    const frame = machineFrame(index, text)
    written += frame.byteLength
    if (socket.write(frame)) continue
    const drained = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), STALL_MS)
      socket.once('drain', () => {
        clearTimeout(timer)
        resolve(true)
      })
    })
    if (!drained) return { written, closed, heldBack: true }
  }
  return { written, closed, heldBack: false }
}

describe('Local Session machine frames from a client that does not read', () => {
  let temporaryRoot = ''
  let handle: LocalSessionServerHandle | null = null
  const clients: Socket[] = []
  let dispatched = 0
  /** While held, every machine frame the Host runs waits, as a slow terminal open does. */
  let held: Promise<void> | null = null
  /** The size of every answer, as a file read of that size would be. */
  let answerText = ''

  beforeEach(async () => {
    temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-machine-flood-'))
    dispatched = 0
    held = null
    answerText = ''
  })

  afterEach(async () => {
    for (const client of clients.splice(0)) client.destroy()
    if (handle) await handle.close()
    handle = null
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  /** Connects as `callerId`, then reads nothing more unless `read` is set. */
  async function listenAs(callerId: string, read = false) {
    const endpoint = path.join(temporaryRoot, 'flood.sock')
    handle = await listenLocalSessionServer(endpoint, {
      hostInstanceId: 'host-current',
      eventHub: new SessionHostEventHub({ hostInstanceId: 'host-current' }),
      liveness: new SessionHostLiveness({ idleGracePeriodMs: 60_000, requestShutdown: vi.fn() }),
      authenticate: async () => ({ callerId }),
      dispatch: async () => ({}),
      dispatchMachine: async ({ channel }) => {
        dispatched += 1
        await held
        if (answerText === '') {
          return { contract: 'machine-v1', channel, result: { kind: 'undefined' } }
        }
        return { contract: 'machine-v1', channel, result: { kind: 'value', value: answerText } }
      },
    })
    const socket = await connectLocalSessionTestClient(endpoint)
    socket.on('error', () => undefined)
    clients.push(socket)
    const reader = new TestFrameReader(socket)
    socket.write(
      encodeLocalSessionFrame({
        protocol: 'openwaggle-local-session',
        supportedRevisions: [LOCAL_SESSION_CURRENT_REVISION],
        clientKind: 'gui',
        clientVersion: 'test',
      }),
    )
    await expect(reader.next()).resolves.toMatchObject({ accepted: true })
    // It never reads again.
    if (!read) socket.pause()
    return { socket, reader }
  }

  // Measured before the fix: +1.3 GB of Host memory from 3,072 frames of 512 KiB.
  it('closes a caller other than the desktop app at its first machine frame', async () => {
    const { socket } = await listenAs('local-user:machine')

    const result = await flood(socket, 512 * 1024)

    expect(result.closed || socket.destroyed).toBe(true)
    expect(result.written).toBeLessThan(HELD_BACK_BELOW_BYTES)
    expect(dispatched).toBe(0)
  }, 30_000)

  // Measured before the fix: +560 MB of Host memory from 600,000 small frames.
  it('stops reading a desktop app that keeps sending and never reads its answers', async () => {
    const { socket } = await listenAs('gui:local-user')

    const result = await flood(socket, 1024)

    expect(result.heldBack).toBe(true)
    expect(result.written).toBeLessThan(HELD_BACK_BELOW_BYTES)
    expect(dispatched).toBeLessThanOrEqual(MAX_MACHINE_FRAMES_PER_CONNECTION)
  }, 30_000)

  // Measured before the fix: +1.3 GB of Host memory from 3,072 frames of 512 KiB.
  it('holds no more than its byte bound of large frames while they wait to run', async () => {
    let release: () => void = () => undefined
    held = new Promise<void>((resolve) => {
      release = resolve
    })
    const frameTextBytes = 512 * 1024
    const { socket } = await listenAs('gui:local-user')

    await flood(socket, frameTextBytes)
    // Every frame the Host kept now runs; a frame it turned away never does.
    release()
    await new Promise((resolve) => setTimeout(resolve, 500))

    expect(socket.destroyed).toBe(false)
    expect(dispatched).toBeGreaterThan(0)
    expect(dispatched).toBeLessThanOrEqual(MAX_MACHINE_BYTES_PER_CONNECTION / frameTextBytes + 1)
  }, 30_000)

  it('refuses a stream acknowledgement from a caller other than the desktop app', async () => {
    const { socket, reader } = await listenAs('local-user:machine', true)
    const closed = new Promise<void>((resolve) => socket.once('close', () => resolve()))

    socket.write(
      encodeLocalSessionFrame({
        kind: 'stream-ack',
        streamId: 'stream-1',
        ack: { kind: 'received', through: 0 },
      }),
    )

    await expect(reader.next()).resolves.toMatchObject({
      kind: 'error',
      code: 'machine_work_requires_desktop_user',
      errorKind: 'authorization',
    })
    await closed
  })

  // Measured before the fix: 256 lanes of 4 MiB answers held +1,030 MB with the connection open.
  // Here 32 lanes of 2 MiB pass the 32 MiB stall bound, which closes the connection in 4 s.
  it('closes a desktop app that leaves its answers unread past the stall bound', async () => {
    answerText = 'y'.repeat(2 * 1024 * 1024)
    const lanes = 32
    const { socket } = await listenAs('gui:local-user')
    for (let index = 0; index < lanes; index += 1) socket.write(machineFrame(index, ''))
    await new Promise((resolve) => setTimeout(resolve, 6_000))

    // What the Host wrote before it closed is still there to read; then the socket ends.
    let receivedBytes = 0
    socket.on('data', (chunk: Buffer) => {
      receivedBytes += chunk.byteLength
    })
    const closed = new Promise<boolean>((resolve) => socket.once('close', () => resolve(true)))
    socket.resume()
    const stillOpen = new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 10_000))

    expect(await Promise.race([closed, stillOpen])).toBe(true)
    expect(dispatched).toBe(lanes)
    expect(receivedBytes).toBeLessThan(lanes * answerText.length)
  }, 30_000)
})
