import type { MachineStreamData } from '@shared/types/local-session-protocol'
import { describe, expect, it, vi } from 'vitest'
import {
  LocalSessionMachineStreams,
  MAX_WAITING_FRAMES_PER_STREAM,
} from '../local-session-machine-streams'
import type { SerializedLocalSessionFrame } from '../local-session-serialized-frame'

function data(text: string) {
  const value: MachineStreamData = {
    kind: 'workspace-files-changed',
    event: { workingPath: '/project', paths: [text], overflow: false },
  }
  return value
}

function recorder() {
  const written: { readonly frame: SerializedLocalSessionFrame; readonly maxBytes: number }[] = []
  const write = vi.fn(async (frame: SerializedLocalSessionFrame, options: { maxBytes: number }) => {
    written.push({ frame, maxBytes: options.maxBytes })
  })
  return { written, write }
}

/** A writer whose writes end only when the test says so, as an outbox the client does not read. */
function heldWriter() {
  const pending: (() => void)[] = []
  const write = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        pending.push(resolve)
      }),
  )
  return { pending, write }
}

async function frameBytes(text: string) {
  const probe = new LocalSessionMachineStreams(async () => undefined)
  await probe.open().send(data(text))
  return probe.outstandingBytes
}

async function settle() {
  for (let turn = 0; turn < 5; turn += 1) await Promise.resolve()
}

describe('Local Session machine streams', () => {
  it('holds frames past the credit until the client acknowledges what it read', async () => {
    const bytes = await frameBytes('x'.repeat(100))
    const { written, write } = recorder()
    const streams = new LocalSessionMachineStreams(write, { bytes: bytes * 2 })
    const stream = streams.open()

    await expect(stream.send(data('x'.repeat(100)))).resolves.toBe(true)
    await expect(stream.send(data('x'.repeat(100)))).resolves.toBe(true)
    const third = stream.send(data('x'.repeat(100)))
    await settle()
    expect(written).toHaveLength(2)

    streams.acknowledge(stream.streamId, { kind: 'received', through: 0 })
    await expect(third).resolves.toBe(true)
    expect(written).toHaveLength(3)
    expect(written.every((entry) => entry.maxBytes === 1024 * 1024)).toBe(true)
    expect(streams.outstandingBytes).toBe(bytes * 2)
  })

  it('bounds the unacknowledged frames as well as their bytes', async () => {
    const { written, write } = recorder()
    const streams = new LocalSessionMachineStreams(write, { frames: 2 })
    const stream = streams.open()

    void stream.send(data('a'))
    void stream.send(data('b'))
    const third = stream.send(data('c'))
    await settle()
    expect(written).toHaveLength(2)
    streams.acknowledge(stream.streamId, { kind: 'received', through: 0 })
    await expect(third).resolves.toBe(true)
  })

  it('keeps one order across the streams of a connection', async () => {
    const bytes = await frameBytes('x')
    const { written, write } = recorder()
    const streams = new LocalSessionMachineStreams(write, { bytes })
    const first = streams.open()
    const second = streams.open()

    void first.send(data('x'))
    const blockedFirst = first.send(data('x'))
    const blockedSecond = second.send(data('x'))
    streams.acknowledge(first.streamId, { kind: 'received', through: 0 })
    await blockedFirst
    expect(written.map((entry) => entry.frame.json)).toEqual([
      expect.stringContaining(first.streamId),
      expect.stringContaining(first.streamId),
    ])
    streams.acknowledge(first.streamId, { kind: 'received', through: 1 })
    await expect(blockedSecond).resolves.toBe(true)
  })

  it('writes a frame larger than the credit alone', async () => {
    const { written, write } = recorder()
    const streams = new LocalSessionMachineStreams(write, { bytes: 10 })

    await expect(streams.open().send(data('x'.repeat(100)))).resolves.toBe(true)
    expect(written).toHaveLength(1)
  })

  it('returns the credit of a closed stream once its frames are written', async () => {
    const bytes = await frameBytes('x')
    const { pending, write } = heldWriter()
    const onClose = vi.fn()
    const streams = new LocalSessionMachineStreams(write, { bytes })
    const closing = streams.open({ onClose })
    const other = streams.open()

    await closing.send(data('x'))
    const dropped = closing.send(data('x'))
    const waiting = other.send(data('x'))
    closing.close()

    await expect(dropped).resolves.toBe(false)
    expect(onClose).toHaveBeenCalledOnce()
    // The closed stream's frame is still in the outbox, so its credit is not free yet.
    await settle()
    expect(write).toHaveBeenCalledOnce()
    pending[0]?.()
    await expect(waiting).resolves.toBe(true)
    expect(write).toHaveBeenCalledTimes(2)
    await expect(closing.send(data('x'))).resolves.toBe(false)
  })

  it('closes a stream whose producer does not wait for credit', async () => {
    const onClose = vi.fn()
    const streams = new LocalSessionMachineStreams(async () => undefined, { frames: 1 })
    const stream = streams.open({ onClose })

    const sends = Array.from({ length: MAX_WAITING_FRAMES_PER_STREAM + 2 }, () =>
      stream.send(data('x')),
    )
    expect(onClose).toHaveBeenCalledOnce()
    const queued = await Promise.all(sends)
    expect(queued[0]).toBe(true)
    expect(queued.slice(1).some(Boolean)).toBe(false)
  })

  it('writes nothing more once its connection closed', async () => {
    const bytes = await frameBytes('x')
    const { written, write } = recorder()
    const streams = new LocalSessionMachineStreams(write, { bytes })
    const first = streams.open()
    const second = streams.open()

    await first.send(data('x'))
    const waiting = second.send(data('x'))
    streams.close()
    await expect(waiting).resolves.toBe(false)
    expect(written).toHaveLength(1)
    expect(streams.outstandingBytes).toBe(0)
  })

  it('tells a stream opened after its connection closed, once the caller holds it', async () => {
    const streams = new LocalSessionMachineStreams(async () => undefined)
    streams.close()
    const holder: { stream?: unknown } = {}
    const onClose = vi.fn(() => {
      expect(holder.stream).toBeDefined()
    })

    holder.stream = streams.open({ onClose })
    expect(onClose).not.toHaveBeenCalled()
    await settle()
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('hands an owner acknowledgement to the stream that owns it', () => {
    const onAcknowledge = vi.fn()
    const streams = new LocalSessionMachineStreams(async () => undefined)
    const stream = streams.open({ onAcknowledge })
    const ack = {
      kind: 'terminal-output',
      ownerKey: 'owner',
      terminalId: 'terminal-1',
      outputGeneration: 1,
      endOffset: 42,
    } as const

    streams.acknowledge(stream.streamId, ack)
    streams.acknowledge('unknown-stream', ack)
    expect(onAcknowledge).toHaveBeenCalledOnce()
    expect(onAcknowledge).toHaveBeenCalledWith(ack)
  })
})
