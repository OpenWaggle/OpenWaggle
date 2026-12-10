import fs from 'node:fs/promises'
import type { Socket } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { Schema } from '@shared/schema'
import { localSessionStreamFrameSchema } from '@shared/schemas/local-session-machine'
import { LOCAL_SESSION_CURRENT_REVISION } from '@shared/types/local-session-protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HostMachineConnection } from '../../application/host-machine-connection'
import { SessionHostEventHub } from '../../application/session-host-event-hub'
import { SessionHostLiveness } from '../../application/session-host-liveness'
import { encodeLocalSessionFrame } from '../local-session-framing'
import { MACHINE_STREAM_CREDIT_BYTES } from '../local-session-machine-streams'
import { type LocalSessionServerHandle, listenLocalSessionServer } from '../local-session-server'
import { connectLocalSessionTestClient, TestFrameReader } from './local-session-server-test-client'

/** A Session detail as large as the biggest real one, left unread by its client. */
const UNREAD_DETAIL_BYTES = 13 * 1024 * 1024
const BURST_BYTES = 64 * 1024 * 1024
const BURST_FRAME_TEXT_BYTES = 128 * 1024
const BURST_FRAMES = BURST_BYTES / BURST_FRAME_TEXT_BYTES
/** Longer than the 4 s a frame may wait for room before the oldest unread reader is closed. */
const READER_PAUSE_MS = 6_000
const PAUSE_AFTER_FRAMES = 16

const isStreamFrame = Schema.is(localSessionStreamFrameSchema)

describe('Local Session machine streams in the outbound budget', () => {
  let temporaryRoot = ''
  let handle: LocalSessionServerHandle | null = null
  const clients: Socket[] = []
  const streamFailures: unknown[] = []
  let framesQueued = 0

  beforeEach(async () => {
    temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-machine-budget-'))
    streamFailures.length = 0
    framesQueued = 0
  })

  afterEach(async () => {
    for (const client of clients.splice(0)) client.destroy()
    if (handle) await handle.close()
    handle = null
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  async function burst(connection: HostMachineConnection) {
    const stream = connection.openStream()
    const text = 'x'.repeat(BURST_FRAME_TEXT_BYTES)
    try {
      for (let index = 0; index < BURST_FRAMES; index += 1) {
        const queued = await stream.send({
          kind: 'workspace-files-changed',
          event: { workingPath: '/project', paths: [text], overflow: false },
        })
        if (!queued) throw new Error('The stream closed during the burst.')
        framesQueued += 1
      }
    } catch (error) {
      streamFailures.push(error)
      throw error
    }
    return { contract: 'machine-v1', channel: 'test:burst', result: { kind: 'undefined' } }
  }

  async function connect(endpoint: string, clientKind: 'gui' | 'cli') {
    const socket = await connectLocalSessionTestClient(endpoint)
    clients.push(socket)
    const reader = new TestFrameReader(socket)
    socket.write(
      encodeLocalSessionFrame({
        protocol: 'openwaggle-local-session',
        supportedRevisions: [LOCAL_SESSION_CURRENT_REVISION],
        clientKind,
        clientVersion: 'test',
      }),
    )
    await expect(reader.next()).resolves.toMatchObject({ accepted: true })
    let closed = false
    socket.once('close', () => {
      closed = true
    })
    return { socket, reader, closed: () => closed }
  }

  it('lets a 64 MiB burst through a paused reader while another holds a 13 MB answer unread', async () => {
    const endpoint = path.join(temporaryRoot, 'machine-budget.sock')
    handle = await listenLocalSessionServer(endpoint, {
      hostInstanceId: 'host-current',
      eventHub: new SessionHostEventHub({ hostInstanceId: 'host-current' }),
      liveness: new SessionHostLiveness({ idleGracePeriodMs: 60_000, requestShutdown: vi.fn() }),
      authenticate: async () => ({ callerId: 'gui:local-user' }),
      dispatch: async () => ({ text: 'x'.repeat(UNREAD_DETAIL_BYTES) }),
      dispatchMachine: ({ connection }) => burst(connection),
    })

    const unread = await connect(endpoint, 'cli')
    unread.socket.pause()
    unread.socket.write(
      encodeLocalSessionFrame({ kind: 'command', requestId: 'detail', payload: {} }),
    )
    await vi.waitFor(() =>
      expect(handle?.outboundByteUsage().pendingBytes).toBeGreaterThan(UNREAD_DETAIL_BYTES),
    )

    const machine = await connect(endpoint, 'gui')
    machine.socket.write(
      encodeLocalSessionFrame({
        kind: 'machine',
        requestId: 'burst',
        channel: 'test:burst',
        laneKey: 'burst',
        args: [],
      }),
    )
    let streamFrames = 0
    let paused = false
    let peakPendingBytes = 0
    let answer: unknown
    while (answer === undefined) {
      const frame = await machine.reader.next()
      peakPendingBytes = Math.max(peakPendingBytes, handle?.outboundByteUsage().pendingBytes ?? 0)
      if (!isStreamFrame(frame)) {
        answer = frame
        continue
      }
      streamFrames += 1
      if (streamFrames === PAUSE_AFTER_FRAMES && !paused) {
        paused = true
        machine.socket.pause()
        await new Promise((resolve) => setTimeout(resolve, READER_PAUSE_MS))
        // The paused reader holds the producer back; the Host does not queue the burst in memory.
        expect(framesQueued - streamFrames).toBeLessThanOrEqual(
          MACHINE_STREAM_CREDIT_BYTES / BURST_FRAME_TEXT_BYTES,
        )
        machine.socket.resume()
      }
      machine.socket.write(
        encodeLocalSessionFrame({
          kind: 'stream-ack',
          streamId: frame.streamId,
          ack: { kind: 'received', through: frame.seq },
        }),
      )
    }
    expect(answer).toMatchObject({ kind: 'response', requestId: 'burst' })
    expect(streamFrames).toBe(BURST_FRAMES)
    expect(streamFailures).toEqual([])
    expect(machine.closed()).toBe(false)
    expect(unread.closed()).toBe(false)
    // The unread answer and its encoding room, plus at most the stream credit and one frame.
    expect(peakPendingBytes).toBeLessThan(
      UNREAD_DETAIL_BYTES * 2 + MACHINE_STREAM_CREDIT_BYTES + 2 * 1024 * 1024,
    )

    unread.socket.resume()
    await expect(unread.reader.next()).resolves.toMatchObject({
      kind: 'response',
      requestId: 'detail',
    })
  }, 60_000)
})
